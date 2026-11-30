'use strict';
const express = require('express');
const crypto = require('node:crypto');
const { z } = require('zod');
const UUID=z.string().uuid();
const text=(max,min=0)=>z.string().trim().min(min).max(max);
const optionalText=max=>z.string().trim().max(max).optional().nullable();

function createMariaDbPlatformMarketplaceRouter(db, options={}) {
  if(!db || db.dialect!=='mariadb' || typeof db.query!=='function' || typeof db.transaction!=='function') throw new TypeError('MariaDB transactional adapter required.');
  if(typeof options.authenticate!=='function'||typeof options.requirePlatformRole!=='function') throw new TypeError('Platform authentication middleware required.');
  const router=express.Router();
  router.use(options.authenticate,options.requirePlatformRole('owner'));
  async function audit(tx,req,action,resource,id,reason){
    await tx.query('INSERT INTO platform_audit_log(actor_user_id,actor_username,action,resource,resource_id,reason,ip_address) VALUES(?,?,?,?,?,?,?)',
      [req.user.id,req.user.username||null,action,resource,String(id),reason,req.ip||null]);
  }
  router.get('/inquiries',async(req,res,next)=>{
    const p=z.object({status:z.enum(['received','reviewed','assigned','closed','deleted']).optional(),limit:z.coerce.number().int().min(1).max(200).default(50)}).strict().safeParse(req.query);
    if(!p.success)return res.status(400).json({error:'Filtri o paginazione richieste non validi.'});
    try{
      const r=await db.query("SELECT i.id,i.city,i.service_type AS serviceType,i.destination_country AS destinationCountry,i.budget_euro AS budgetEuro,i.notes,i.contact_email AS contactEmail,i.contact_phone AS contactPhone,i.privacy_consent AS privacyConsent,i.status,i.created_at AS createdAt,a.id AS assignmentId,a.provider_id AS assignedProviderId,p.business_name AS assignedProviderName,a.assigned_at AS assignedAt FROM inquiries i LEFT JOIN inquiry_provider_assignments a ON a.inquiry_id=i.id AND a.status='active' LEFT JOIN providers p ON p.id=a.provider_id WHERE ((? IS NULL AND i.status<>'deleted') OR i.status=?) ORDER BY i.created_at DESC,i.id DESC LIMIT ?",
      [p.data.status||null,p.data.status||null,p.data.limit]);
      res.json({data:r.rows});
    }catch(e){next(e);}
  });
  router.get('/inquiries/:id/assignments',async(req,res,next)=>{
    const id=z.coerce.number().int().positive().safeParse(req.params.id);if(!id.success)return res.status(400).json({error:'Identificativo richiesta non valido.'});
    try{const r=await db.query('SELECT a.id,a.provider_id AS providerId,p.business_name AS providerName,a.status,a.assigned_at AS assignedAt,a.revoked_at AS revokedAt,a.revocation_reason AS revocationReason,ua.username AS assignedBy,ur.username AS revokedBy FROM inquiry_provider_assignments a JOIN providers p ON p.id=a.provider_id LEFT JOIN app_users ua ON ua.id=a.assigned_by_user_id LEFT JOIN app_users ur ON ur.id=a.revoked_by_user_id WHERE a.inquiry_id=? ORDER BY a.assigned_at DESC,a.id DESC',[id.data]);res.json({data:r.rows});}catch(e){next(e);}
  });
  router.post('/inquiries/:id/assign',async(req,res,next)=>{
    const id=z.coerce.number().int().positive().safeParse(req.params.id),p=z.object({providerId:UUID,reason:text(500,10)}).strict().safeParse(req.body);
    if(!id.success||!p.success)return res.status(400).json({error:'Richiesta, impresa o motivazione non valide.'});
    try{
      const out=await db.transaction(async tx=>{
        const i=await tx.query('SELECT id,status FROM inquiries WHERE id=? FOR UPDATE',[id.data]);if(!i.rowCount)return {status:404,body:{error:'Richiesta non trovata.'}};
        if(!['received','reviewed'].includes(i.rows[0].status))return {status:409,body:{error:'La richiesta non è disponibile per una nuova assegnazione.'}};
        const provider=await tx.query("SELECT id,status FROM providers WHERE id=? FOR UPDATE",[p.data.providerId]);if(!provider.rowCount)return {status:404,body:{error:'Impresa non trovata.'}};
        if(provider.rows[0].status!=='verified')return {status:409,body:{error:'La richiesta può essere assegnata soltanto a un’impresa verificata.'}};
        const assignmentId=crypto.randomUUID();
        await tx.query("INSERT INTO inquiry_provider_assignments(id,inquiry_id,provider_id,assigned_by_user_id,status) VALUES(?,?,?,?,'active')",[assignmentId,id.data,p.data.providerId,req.user.id]);
        await tx.query("UPDATE inquiries SET status='assigned' WHERE id=?",[id.data]);
        await audit(tx,req,'platform.inquiry.assigned','inquiry',id.data,p.data.reason);
        return {status:201,body:{data:{id:assignmentId,providerId:p.data.providerId,status:'active'},message:'Richiesta assegnata.'}};
      });res.status(out.status).json(out.body);
    }catch(e){if(e.code==='ER_DUP_ENTRY')return res.status(409).json({error:'La richiesta ha già un’impresa assegnataria attiva.'});next(e);}
  });
  router.patch('/inquiries/:id/status',async(req,res,next)=>{
    const id=z.coerce.number().int().positive().safeParse(req.params.id),p=z.object({status:z.enum(['reviewed','closed']),reason:text(500,10)}).strict().safeParse(req.body);
    if(!id.success||!p.success)return res.status(400).json({error:'Stato o motivazione non validi.'});
    try{const out=await db.transaction(async tx=>{
      const cur=await tx.query('SELECT id,status FROM inquiries WHERE id=? FOR UPDATE',[id.data]);if(!cur.rowCount)return {status:404,body:{error:'Richiesta non trovata.'}};
      const allowed={received:['reviewed','closed'],reviewed:['closed'],assigned:['closed'],closed:[],deleted:[]};
      if(!allowed[cur.rows[0].status]?.includes(p.data.status))return {status:409,body:{error:'Transizione di stato non consentita.'}};
      if(p.data.status==='closed'&&cur.rows[0].status==='assigned'){
        const rev=await tx.query("UPDATE inquiry_provider_assignments SET status='revoked',revoked_at=NOW(3),revoked_by_user_id=?,revocation_reason=? WHERE inquiry_id=? AND status='active'",[req.user.id,p.data.reason,id.data]);
        if(rev.rowCount)await audit(tx,req,'platform.inquiry.assignment_revoked','inquiry',id.data,p.data.reason);
      }
      await tx.query('UPDATE inquiries SET status=? WHERE id=?',[p.data.status,id.data]);
      await audit(tx,req,'platform.inquiry.status_changed','inquiry',id.data,p.data.reason);
      return {status:200,body:{data:{id:id.data,status:p.data.status}}};
    });res.status(out.status).json(out.body);}catch(e){next(e);}
  });
  router.get('/provider-applications',async(req,res,next)=>{
    const p=z.object({status:z.enum(['pending','approved','rejected']).optional(),limit:z.coerce.number().int().min(1).max(200).default(50)}).strict().safeParse(req.query);if(!p.success)return res.status(400).json({error:'Filtri candidature non validi.'});
    try{const r=await db.query('SELECT id,business_name AS businessName,vat_number AS vatNumber,city,province,email,phone,website,status,created_at AS createdAt FROM provider_applications WHERE (? IS NULL OR status=?) ORDER BY created_at DESC,id DESC LIMIT ?',[p.data.status||null,p.data.status||null,p.data.limit]);res.json({data:r.rows});}catch(e){next(e);}
  });
  router.post('/provider-applications/:id/approve',async(req,res,next)=>{
    const id=z.coerce.number().int().positive().safeParse(req.params.id),p=z.object({reason:text(500,10)}).strict().safeParse(req.body);if(!id.success||!p.success)return res.status(400).json({error:'Identificativo o motivazione non validi.'});
    try{const out=await db.transaction(async tx=>{
      const r=await tx.query('SELECT id,business_name,vat_number,city,province,email,phone,website,status FROM provider_applications WHERE id=? FOR UPDATE',[id.data]);if(!r.rowCount)return {status:404,body:{error:'Candidatura non trovata.'}};
      const a=r.rows[0];if(a.status!=='pending')return {status:409,body:{error:'La candidatura è già stata gestita.'}};
      const dupe=await tx.query('SELECT id FROM providers WHERE vat_number=?',[a.vat_number]);if(dupe.rowCount)return {status:409,body:{error:'Esiste già un’impresa con questa partita IVA.'}};
      const providerId=crypto.randomUUID();
      await tx.query("INSERT INTO providers(id,business_name,vat_number,city,province,email,phone,website,status) VALUES(?,?,?,?,?,?,?,?,'pending')",[providerId,a.business_name,a.vat_number,a.city,a.province,a.email,a.phone,a.website]);
      await tx.query("UPDATE provider_applications SET status='approved' WHERE id=?",[id.data]);
      await audit(tx,req,'platform.provider_application.approved','provider_application',id.data,p.data.reason);
      return {status:201,body:{data:{id:providerId,businessName:a.business_name,vatNumber:a.vat_number,status:'pending'},message:'Candidatura approvata. L’impresa resta non verificata e non è pubblica.'}};
    });res.status(out.status).json(out.body);}catch(e){if(e.code==='ER_DUP_ENTRY')return res.status(409).json({error:'Partita IVA già registrata.'});next(e);}
  });
  router.post('/provider-applications/:id/reject',async(req,res,next)=>{
    const id=z.coerce.number().int().positive().safeParse(req.params.id),p=z.object({reason:text(500,10)}).strict().safeParse(req.body);if(!id.success||!p.success)return res.status(400).json({error:'Identificativo o motivazione non validi.'});
    try{const out=await db.transaction(async tx=>{const r=await tx.query('SELECT id,status FROM provider_applications WHERE id=? FOR UPDATE',[id.data]);if(!r.rowCount)return {status:404,body:{error:'Candidatura non trovata.'}};if(r.rows[0].status!=='pending')return {status:409,body:{error:'Candidatura già gestita.'}};await tx.query("UPDATE provider_applications SET status='rejected' WHERE id=?",[id.data]);await audit(tx,req,'platform.provider_application.rejected','provider_application',id.data,p.data.reason);return {status:200,body:{message:'Candidatura rifiutata.'}};});res.status(out.status).json(out.body);}catch(e){next(e);}
  });
  router.get('/providers',async(_req,res,next)=>{try{const r=await db.query("SELECT id,business_name AS businessName,vat_number AS vatNumber,city,province,email,phone,website,status,verification_date AS verificationDate,created_at AS createdAt FROM providers ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'verified' THEN 1 ELSE 2 END,business_name LIMIT 300");res.json({data:r.rows});}catch(e){next(e);}});
  router.post('/providers/:id/verify',async(req,res,next)=>{
    const id=UUID.safeParse(req.params.id),p=z.object({documentsReviewed:z.literal(true),reason:text(500,10)}).strict().safeParse(req.body);if(!id.success||!p.success)return res.status(400).json({error:'Conferma i documenti e inserisci una motivazione.'});
    try{const out=await db.transaction(async tx=>{const r=await tx.query('SELECT id,status FROM providers WHERE id=? FOR UPDATE',[id.data]);if(!r.rowCount)return {status:404,body:{error:'Impresa non trovata.'}};if(r.rows[0].status!=='pending')return {status:409,body:{error:'Solo un’impresa in attesa può essere verificata.'}};await tx.query("UPDATE providers SET status='verified',verification_date=NOW(3) WHERE id=?",[id.data]);await audit(tx,req,'platform.provider.verified','provider',id.data,p.data.reason);return {status:200,body:{data:{id:id.data,status:'verified'},message:'Impresa verificata.'}};});res.status(out.status).json(out.body);}catch(e){next(e);}
  });
  const priceSchema=z.object({providerId:UUID,serviceTypeId:UUID,title:text(180,1),totalEuro:z.number().nonnegative().max(10000000).nullable().optional(),vatIncluded:z.boolean().nullable().optional(),includedItems:z.array(text(240,1)).max(100).optional().default([]),excludedItems:z.array(text(240,1)).max(100).optional().default([]),thirdPartyCostsNote:optionalText(1500),validFrom:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),validUntil:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()}).strict();
  router.get('/price-lists',async(_req,res,next)=>{try{const r=await db.query('SELECT pl.id,pl.provider_id AS providerId,p.business_name AS businessName,p.status AS providerStatus,pl.service_type_id AS serviceTypeId,st.label AS serviceLabel,pl.title,pl.total_euro AS totalEuro,pl.vat_included AS vatIncluded,pl.included_items AS includedItems,pl.excluded_items AS excludedItems,pl.third_party_costs_note AS thirdPartyCostsNote,pl.valid_from AS validFrom,pl.valid_until AS validUntil,pl.published,pl.created_at AS createdAt FROM price_lists pl JOIN providers p ON p.id=pl.provider_id JOIN service_types st ON st.id=pl.service_type_id ORDER BY p.business_name,pl.created_at DESC LIMIT 300');res.json({data:r.rows});}catch(e){next(e);}});
  router.post('/price-lists',async(req,res,next)=>{
    const p=priceSchema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Dati listino non validi.'});
    try{const out=await db.transaction(async tx=>{const v=p.data;const provider=await tx.query('SELECT id,status FROM providers WHERE id=? FOR UPDATE',[v.providerId]);if(!provider.rowCount)return {status:404,body:{error:'Impresa non trovata.'}};if(provider.rows[0].status!=='verified')return {status:409,body:{error:'Listini consentiti solo per imprese verificate.'}};const service=await tx.query('SELECT id FROM service_types WHERE id=? AND active=TRUE',[v.serviceTypeId]);if(!service.rowCount)return {status:400,body:{error:'Servizio non disponibile.'}};const id=crypto.randomUUID();await tx.query('INSERT INTO price_lists(id,provider_id,service_type_id,title,total_euro,vat_included,included_items,excluded_items,third_party_costs_note,valid_from,valid_until,published) VALUES(?,?,?,?,?,?,?,?,?,?,?,FALSE)',[id,v.providerId,v.serviceTypeId,v.title,v.totalEuro??null,v.vatIncluded??null,JSON.stringify(v.includedItems),JSON.stringify(v.excludedItems),v.thirdPartyCostsNote||null,v.validFrom||null,v.validUntil||null]);await audit(tx,req,'platform.price_list.created','price_list',id,'Creato listino non pubblicato');return {status:201,body:{data:{id,providerId:v.providerId,title:v.title,published:false}}};});res.status(out.status).json(out.body);}catch(e){next(e);}
  });
  router.patch('/price-lists/:id/publication',async(req,res,next)=>{
    const id=UUID.safeParse(req.params.id),p=z.object({published:z.boolean(),reason:text(500,10)}).strict().safeParse(req.body);if(!id.success||!p.success)return res.status(400).json({error:'Stato o motivazione listino non validi.'});
    try{const out=await db.transaction(async tx=>{const r=await tx.query('SELECT pl.id,pl.provider_id,p.status AS providerStatus FROM price_lists pl JOIN providers p ON p.id=pl.provider_id WHERE pl.id=? FOR UPDATE',[id.data]);if(!r.rowCount)return {status:404,body:{error:'Listino non trovato.'}};if(p.data.published&&r.rows[0].providerStatus!=='verified')return {status:409,body:{error:'Non puoi pubblicare un listino di un’impresa non verificata.'}};await tx.query('UPDATE price_lists SET published=? WHERE id=?',[p.data.published,id.data]);await audit(tx,req,p.data.published?'platform.price_list.published':'platform.price_list.unpublished','price_list',id.data,p.data.reason);return {status:200,body:{data:{id:id.data,published:p.data.published}}};});res.status(out.status).json(out.body);}catch(e){next(e);}
  });
  return router;
}
module.exports=createMariaDbPlatformMarketplaceRouter;
