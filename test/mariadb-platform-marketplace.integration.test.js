'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const express=require('express');
const http=require('node:http');
const mariadb=require('mariadb');
const {createMariaDbAdapter}=require('../database-adapter-mariadb');
const createRouter=require('../platform-marketplace-routes');
const urlValue=process.env.MARIADB_TEST_URL;

test('MariaDB platform marketplace HTTP routes manage requests, applications, providers and price lists', {skip:!urlValue}, async()=>{
 const url=new URL(urlValue), database=decodeURIComponent(url.pathname.slice(1));
 if(!['127.0.0.1','localhost','::1'].includes(url.hostname)||!database.endsWith('_test'))throw new Error('Safety stop: platform marketplace requires loopback _test database.');
 const raw=mariadb.createPool({host:url.hostname,port:Number(url.port||3306),user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),database,connectionLimit:3});
 const db=createMariaDbAdapter(raw), userId=crypto.randomUUID(), providerId=crypto.randomUUID(), unverifiedId=crypto.randomUUID();
 const inquiryEmail='marketplace-'+userId.slice(0,8)+'@example.invalid', vat='MP'+userId.slice(0,8);
 let inquiryId, applicationId, priceId;
 const app=express();app.use(express.json());
 app.use('/api/v1/platform',createRouter(db,{authenticate(req,_res,next){req.user={id:userId,username:'platform-owner-test'};next();},requirePlatformRole(){return (_req,_res,next)=>next();}}));
 const server=http.createServer(app);await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 try{
  await db.query("INSERT INTO app_users(id,username,display_name,password_hash,role,active) VALUES(?,?,?,'test-hash','platform_owner',TRUE)",[userId,'market-owner-'+userId.slice(0,8),'Market Owner']);
  await db.query("INSERT INTO providers(id,business_name,vat_number,city,status,verification_date) VALUES(?,?,?,'Brescia','verified',NOW(3))",[providerId,'Impresa verificata test',vat+'V']);
  await db.query("INSERT INTO providers(id,business_name,vat_number,city,status) VALUES(?,?,?,'Brescia','pending')",[unverifiedId,'Impresa pending test',vat+'P']);
  const ins=await db.query("INSERT INTO inquiries(city,service_type,contact_email,privacy_consent,status) VALUES('Brescia','burial',?,TRUE,'received')",[inquiryEmail]);inquiryId=ins.insertId;
  let response=await fetch(base+'/api/v1/platform/inquiries');assert.equal(response.status,200);assert.equal((await response.json()).data.some(x=>Number(x.id)===Number(inquiryId)),true);
  response=await fetch(base+'/api/v1/platform/inquiries/'+inquiryId+'/assign',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({providerId,reason:'Assegnazione test automatizzato'})});
  assert.equal(response.status,201);
  response=await fetch(base+'/api/v1/platform/inquiries/'+inquiryId+'/assignments');assert.equal(response.status,200);assert.equal((await response.json()).data.length,1);
  const appl=await db.query("INSERT INTO provider_applications(business_name,vat_number,city,province,email,phone,status) VALUES(?,?,?,?,?,?,'pending')",['Nuova candidatura test',vat+'A','Brescia','BS',inquiryEmail,'0300000000']);applicationId=appl.insertId;
  response=await fetch(base+'/api/v1/platform/provider-applications');assert.equal(response.status,200);assert.equal((await response.json()).data.some(x=>Number(x.id)===Number(applicationId)),true);
  response=await fetch(base+'/api/v1/platform/provider-applications/'+applicationId+'/approve',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({reason:'Verifica documentale test'})});assert.equal(response.status,201);
  response=await fetch(base+'/api/v1/platform/providers/'+unverifiedId+'/verify',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({documentsReviewed:true,reason:'Documenti verificati nel test'})});assert.equal(response.status,200);
  const service=await db.query("SELECT id FROM service_types WHERE code='burial' AND active=TRUE LIMIT 1");
  response=await fetch(base+'/api/v1/platform/price-lists',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({providerId,serviceTypeId:service.rows[0].id,title:'Listino test API',totalEuro:1500,vatIncluded:true,includedItems:['Servizio base'],excludedItems:[]})});
  assert.equal(response.status,201);priceId=(await response.json()).data.id;
  response=await fetch(base+'/api/v1/platform/price-lists/'+priceId+'/publication',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({published:true,reason:'Pubblicazione solo test'})});assert.equal(response.status,200);
  response=await fetch(base+'/api/v1/platform/inquiries/'+inquiryId+'/status',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({status:'closed',reason:'Chiusura test e revoca assegnazione'})});assert.equal(response.status,200);
 }finally{
  await new Promise(r=>server.close(r));
  if(inquiryId){await db.query('DELETE FROM inquiry_provider_assignments WHERE inquiry_id=?',[inquiryId]);await db.query('DELETE FROM inquiries WHERE id=?',[inquiryId]);}
  if(applicationId)await db.query('DELETE FROM provider_applications WHERE id=?',[applicationId]);
  if(priceId)await db.query('DELETE FROM price_lists WHERE id=?',[priceId]);
  await db.query('DELETE FROM platform_audit_log WHERE actor_user_id=?',[userId]);
  await db.query('DELETE FROM providers WHERE id IN (?,?)',[providerId,unverifiedId]);
  await db.query('DELETE FROM app_users WHERE id=?',[userId]);
  await db.close();
 }
});
