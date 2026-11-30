'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const http=require('node:http');
const createRouter=require('../provider-portal-invitation-routes-mariadb');
const PROVIDER='22222222-2222-4222-8222-222222222222';
const USER='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
async function withServer(pool,fn,role='provider_admin'){
 const app=express(); app.use(express.json());
 app.use('/portal',createRouter({pool,authenticate(req,res,next){req.user={id:role==='provider_operator'?'operator-user':USER,role:'user'};req.provider={providerId:PROVIDER,role};next();},sendInvitationEmail:async()=>{},publicAppUrl:'https://funeralsmart.app'}));
 const server=http.createServer(app); await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{await fn('http://127.0.0.1:'+server.address().port);}finally{await new Promise(resolve=>server.close(resolve));}
}
function fakePool({rows=[],transactionResult}={}){
 const calls=[];
 return {dialect:'mariadb',calls,async query(sql,args){calls.push({sql,args});if(/FROM provider_user_access access/.test(sql))return {rows:[{providerId:PROVIDER,role:args?.[0]==='operator-user'?'provider_operator':'provider_admin',businessName:'Impresa test'}],rowCount:1};return {rows,rowCount:rows.length};},
  async transaction(work){return work({async query(sql,args){calls.push({sql,args});if(transactionResult)return transactionResult(sql,args);return {rows:[],rowCount:0,insertId:1};}});}
 };
}
test('MariaDB invitation router requires transaction-capable MariaDB adapter',()=>{
 assert.throws(()=>createRouter({pool:{dialect:'postgres',query(){},transaction(){}},authenticate(_q,_s,n){n();}}),/MariaDB adapter/);
});
test('provider operators cannot list or revoke invitations',async()=>{
 const pool=fakePool();
 await withServer(pool,async url=>{
  const list=await fetch(url+'/portal/invitations'); assert.equal(list.status,403);
  const revoke=await fetch(url+'/portal/invitations/11111111-1111-4111-8111-111111111111',{method:'DELETE'}); assert.equal(revoke.status,403);
  assert.equal(pool.calls.length,2);
 },'provider_operator');
});
test('provider admin invitation history is provider scoped and parameterized',async()=>{
 const pool=fakePool({rows:[{id:'invite-1',email:'collega@example.com'}]});
 await withServer(pool,async url=>{
  const response=await fetch(url+'/portal/invitations'); assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const query=pool.calls.find(x=>/FROM provider_user_invitations/.test(x.sql));
  assert.deepEqual(query.args,[PROVIDER]);
  assert.match(query.sql,/WHERE provider_id = \\?/);
  assert.doesNotMatch(query.sql,/\\$1/);
 });
});
test('invitation creation validates email and role before any database operation',async()=>{
 const pool=fakePool();
 await withServer(pool,async url=>{
  const response=await fetch(url+'/portal/invitations',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'not-an-email',role:'owner'})});
  assert.equal(response.status,400);
  assert.equal(pool.calls.length,1);
 });
});
test('invitation acceptance requires an authenticated user and valid token payload',async()=>{
 const pool=fakePool();
 await withServer(pool,async url=>{
  const response=await fetch(url+'/portal/invitations/accept',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:'short'})});
  assert.equal(response.status,400);
  assert.equal(pool.calls.length,0);
 });
});

 
test('invitation creation rejects an email with a revoked membership instead of issuing an unusable token',async()=>{
 const pool=fakePool({transactionResult(sql){
  if(/SELECT business_name/.test(sql)) return {rows:[{businessName:'Impresa test'}],rowCount:1};
  if(/FROM provider_user_access access/.test(sql)) return {rows:[{id:'revoked-access',status:'revoked'}],rowCount:1};
  return {rows:[],rowCount:0,insertId:1};
 }});
 await withServer(pool,async url=>{
  const response=await fetch(url+'/portal/invitations',{
   method:'POST',
   headers:{'content-type':'application/json'},
   body:JSON.stringify({email:'collega@example.com',role:'provider_operator'})
  });
  assert.equal(response.status,409);
  assert.match((await response.json()).error,/accesso precedente revocato o sospeso/i);
  assert.equal(pool.calls.some(call=>/INSERT INTO provider_user_invitations/.test(call.sql)),false);
 });
});
