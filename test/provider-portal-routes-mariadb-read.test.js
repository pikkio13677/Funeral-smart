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
function fakePool(){
 const calls=[];
 return {dialect:'mariadb',calls,async query(sql,args){
 calls.push({sql,args});
 if(/LIMIT 1$/.test(sql.trim())) return {rowCount:1,rows:[{assignmentId:ASSIGNMENT,contactEmail:null,contactPhone:null}]};
 return {rowCount:1,rows:[{assignmentId:ASSIGNMENT}]};
 }};
}
test('MariaDB read-router rejects non MariaDB pools',()=>{
 assert.throws(()=>createRouter({query(){}},{authenticate(_q,_s,n){n();}}),/MariaDB adapter/);
});
test('MariaDB inquiries list is provider scoped and parameterized',async()=>{
 const pool=fakePool();
 await server(pool,async url=>{
  const r=await fetch(url+'/portal/inquiries?limit=7&offset=2'); assert.equal(r.status,200);
  assert.deepEqual(pool.calls[0].args,[PROVIDER,7,2]);
  assert.match(pool.calls[0].sql,/assignment\.provider_id = \?/);
  assert.doesNotMatch(pool.calls[0].sql,/\$1/);
 });
});
test('MariaDB inquiry details query scopes assignment to provider and gates contact details',async()=>{
 const pool=fakePool();
 await server(pool,async url=>{
  const r=await fetch(url+'/portal/inquiries/'+ASSIGNMENT); assert.equal(r.status,200);
  assert.deepEqual(pool.calls[0].args,[ASSIGNMENT,PROVIDER]);
  assert.match(pool.calls[0].sql,/CASE WHEN response.status = 'accepted'/);
 });
});
test('MariaDB mutation endpoint is deliberately unavailable in read conversion phase',async()=>{
 const pool=fakePool();
 await server(pool,async url=>{
  const r=await fetch(url+'/portal/inquiries/'+ASSIGNMENT+'/response',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({status:'accepted',reason:'Motivazione di test valida'})});
  assert.equal(r.status,501);
 });
});
test('MariaDB analytics endpoint remains explicitly unavailable',async()=>{
 const pool=fakePool();
 await server(pool,async url=>{
  const r=await fetch(url+'/portal/dashboard/analytics'); assert.equal(r.status,501);
 });
});
