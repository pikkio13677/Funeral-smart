'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const http=require('node:http');
const createRouter=require('../provider-portal-routes-mariadb-read');
const PROVIDER='22222222-2222-4222-8222-222222222222';
const ASSIGNMENT='33333333-3333-4333-8333-333333333333';
async function server(pool,fn){
 const app=express(); app.use(express.json());
 app.use('/portal',createRouter(pool,{authenticate(req,res,next){req.user={id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'};next();}}));
 const s=http.createServer(app); await new Promise(r=>s.listen(0,'127.0.0.1',r));
 try{await fn('http://127.0.0.1:'+s.address().port);}finally{await new Promise(r=>s.close(r));}
}
function fakePool(options={}){
 const calls=[];
 return {dialect:'mariadb',calls,
  async query(sql,args){
   calls.push({sql,args});
   if(/FROM provider_user_access/.test(sql)) return {rowCount:1,rows:[{providerId:PROVIDER,role:'provider_admin',businessName:'Impresa test'}]};
   if(/AS newCount/.test(sql)) return {rowCount:1,rows:[{newCount:0,acceptedCount:0,rejectedCount:0,activeCount:0}]};
   if(/LIMIT 1$/.test(sql.trim())) return {rowCount:1,rows:[{assignmentId:ASSIGNMENT,contactEmail:null,contactPhone:null}]};
   return {rowCount:1,rows:[{assignmentId:ASSIGNMENT}]};
  },
  async transaction(work){
   const tx={async query(sql,args){
    calls.push({sql,args});
    if(/FROM inquiry_provider_assignments/.test(sql)) return options.missingAssignment?{rowCount:0,rows:[]}:{rowCount:1,rows:[{id:ASSIGNMENT,inquiryId:42,status:'active'}]};
    if(/FROM inquiries/.test(sql)) return {rowCount:1,rows:[{id:42,status:'assigned'}]};
    if(/FROM provider_inquiry_responses/.test(sql)) return options.alreadyResponded?{rowCount:1,rows:[{id:'existing'}]}:{rowCount:0,rows:[]};
    return {rowCount:1,rows:[]};
   }};
   return work(tx);
  }
 };
}
test('MariaDB read-router rejects non MariaDB pools',()=>{
 assert.throws(()=>createRouter({query(){}},{authenticate(_q,_s,n){n();}}),/MariaDB adapter/);
});
test('MariaDB inquiries list is provider scoped and parameterized',async()=>{
 const pool=fakePool();
 await server(pool,async url=>{
  const r=await fetch(url+'/portal/inquiries?limit=7&offset=2'); assert.equal(r.status,200);
  const query=pool.calls.find(x=>/FROM inquiry_provider_assignments/.test(x.sql));
  assert.deepEqual(query.args,[PROVIDER,7,2]);
  assert.match(query.sql,/assignment\.provider_id = \?/);
  assert.doesNotMatch(query.sql,/\$1/);
 });
});
test('MariaDB inquiry details query scopes assignment to provider and gates contact details',async()=>{
 const pool=fakePool();
 await server(pool,async url=>{
  const r=await fetch(url+'/portal/inquiries/'+ASSIGNMENT); assert.equal(r.status,200);
  const query=pool.calls.find(x=>/FROM inquiry_provider_assignments/.test(x.sql));
  assert.deepEqual(query.args,[ASSIGNMENT,PROVIDER]);
  assert.match(query.sql,/CASE WHEN response.status = 'accepted'/);
 });
});
test('MariaDB provider response is inserted transactionally and audited',async()=>{
 const pool=fakePool();
 await server(pool,async url=>{
  const r=await fetch(url+'/portal/inquiries/'+ASSIGNMENT+'/response',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({status:'accepted',reason:'Contatto autorizzato dalla famiglia'})});
  assert.equal(r.status,200);
  assert.equal((await r.json()).data.status,'accepted');
  const insert=pool.calls.find(x=>/INSERT INTO provider_inquiry_responses/.test(x.sql));
  const audit=pool.calls.find(x=>/INSERT INTO provider_portal_audit_log/.test(x.sql));
  assert.deepEqual(insert.args.slice(1),[ASSIGNMENT,PROVIDER,'accepted','Contatto autorizzato dalla famiglia','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']);
  assert.deepEqual(audit.args,[PROVIDER,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',ASSIGNMENT,'inquiry.accepted','Contatto autorizzato dalla famiglia']);
 });
});
test('MariaDB provider response rejects duplicate responses and out-of-scope assignments',async()=>{
 const duplicate=fakePool({alreadyResponded:true});
 await server(duplicate,async url=>{
  const r=await fetch(url+'/portal/inquiries/'+ASSIGNMENT+'/response',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({status:'rejected',reason:'Non possiamo erogare il servizio'})});
  assert.equal(r.status,409);
 });
 const missing=fakePool({missingAssignment:true});
 await server(missing,async url=>{
  const r=await fetch(url+'/portal/inquiries/'+ASSIGNMENT+'/response',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({status:'accepted',reason:'Contatto autorizzato dalla famiglia'})});
  assert.equal(r.status,404);
 });
});
test('MariaDB provider dashboard returns zero counts when the provider has no assignments',async()=>{
 const pool=fakePool();
 await server(pool,async url=>{
  const r=await fetch(url+'/portal/dashboard');
  assert.equal(r.status,200);
  const body=await r.json();
  assert.equal(Number(body.data.counts.newCount),0);
  assert.equal(Number(body.data.counts.acceptedCount),0);
  assert.equal(Number(body.data.counts.rejectedCount),0);
  assert.equal(Number(body.data.counts.activeCount),0);
  const summary=pool.calls.find(x=>/AS newCount/.test(x.sql));
  assert.ok(summary.sql.includes('COALESCE(SUM(CASE WHEN response.id IS NULL'));
  assert.ok(summary.sql.includes("COALESCE(SUM(CASE WHEN response.status = 'accepted'"));
  assert.ok(summary.sql.includes("COALESCE(SUM(CASE WHEN response.status = 'rejected'"));
 });
});
test('MariaDB analytics endpoint returns provider-admin summary and six-month trend',async()=>{
 const pool=fakePool();
 await server(pool,async url=>{
  const r=await fetch(url+'/portal/dashboard/analytics');
  assert.equal(r.status,200);
  assert.equal(r.headers.get('cache-control'),'no-store');
  const body=await r.json();
  assert.equal(body.data.trend.length,6);
  assert.equal(typeof body.data.summary.monthRequests,'number');
  assert.equal(typeof body.data.summary.activeMembers,'number');
 });
});
