'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const http=require('node:http');
const createRouter=require('../provider-portal-membership-routes-mariadb');
const PROVIDER='22222222-2222-4222-8222-222222222222';
const ACCESS='33333333-3333-4333-8333-333333333333';
const USER='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
async function withServer(pool,fn,role='provider_admin'){
 pool.contextRole=role;
 const app=express(); app.use(express.json());
 app.use('/portal',createRouter({pool,authenticate(req,res,next){req.user={id:USER};req.provider={providerId:PROVIDER,role};next();}}));
 const server=http.createServer(app); await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{await fn('http://127.0.0.1:'+server.address().port);}finally{await new Promise(resolve=>server.close(resolve));}
}
function fakePool({adminCount=2,memberRole='provider_operator',memberStatus='active',missing=false,providerVerified=true}={}){
 const calls=[];
 const pool={dialect:'mariadb',calls,
  async query(sql,args){calls.push({sql,args});if(/FROM provider_user_access access/.test(sql))return {rowCount:1,rows:[{providerId:PROVIDER,role:pool.contextRole||'provider_admin',businessName:'Impresa'}]};return {rowCount:0,rows:[]};},
  async transaction(work){return work({async query(sql,args){calls.push({sql,args});
   if(/FROM providers WHERE id/.test(sql))return providerVerified?{rowCount:1,rows:[{id:PROVIDER}]}:{rowCount:0,rows:[]};
   if(/FROM provider_user_access WHERE id/.test(sql))return missing?{rowCount:0,rows:[]}:{rowCount:1,rows:[{id:ACCESS,userId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',role:memberRole,status:memberStatus}]};
   if(/COUNT\(\*\) AS adminCount/.test(sql))return {rowCount:1,rows:[{adminCount}]};
   return {rowCount:1,rows:[]};
  }});}
 };
 return pool;
}
test('MariaDB membership router requires MariaDB transaction adapter',()=>assert.throws(()=>createRouter({pool:{dialect:'postgres',query(){},transaction(){}},authenticate(_q,_s,n){n();}}),/MariaDB adapter/));
test('provider operators cannot list or modify memberships',async()=>{
 const pool=fakePool();
 await withServer(pool,async url=>{
  assert.equal((await fetch(url+'/portal/members')).status,403);
  assert.equal((await fetch(url+'/portal/members/'+ACCESS,{method:'DELETE'})).status,403);
  assert.equal(pool.calls.length,2);
 },'provider_operator');
});
test('membership listing is provider scoped and never cacheable',async()=>{
 const pool=fakePool();
 await withServer(pool,async url=>{
  const r=await fetch(url+'/portal/members');assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
  const q=pool.calls.find(x=>/SELECT access.id, access.user_id/.test(x.sql));assert.deepEqual(q.args,[PROVIDER]);assert.match(q.sql,/WHERE access/);
 });
});
test('cannot demote or revoke the last active provider administrator',async()=>{
 for(const method of ['PATCH','DELETE']){
  const pool=fakePool({adminCount:1,memberRole:'provider_admin'});
  await withServer(pool,async url=>{
   const r=await fetch(url+'/portal/members/'+ACCESS+(method==='PATCH'?'/role':''),{method,headers:{'content-type':'application/json'},...(method==='PATCH'?{body:JSON.stringify({role:'provider_operator'})}:{})});
   assert.equal(r.status,409);
   assert.match((await r.json()).error,/ultimo amministratore/);
   assert.equal(pool.calls.some(x=>/UPDATE provider_user_access/.test(x.sql)),false);
  });
 }
});
test('provider admin can change a collaborator role and records audit in transaction',async()=>{
 const pool=fakePool({adminCount:2,memberRole:'provider_operator'});
 await withServer(pool,async url=>{
  const r=await fetch(url+'/portal/members/'+ACCESS+'/role',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({role:'provider_admin'})});
  assert.equal(r.status,200);assert.equal((await r.json()).data.role,'provider_admin');
  const update=pool.calls.find(x=>/UPDATE provider_user_access/.test(x.sql));assert.deepEqual(update.args,['provider_admin',ACCESS,PROVIDER]);
  const audit=pool.calls.find(x=>/provider.membership.role_changed/.test(x.sql));assert.ok(audit);
 });
});
test('revoking a collaborator changes status instead of deleting history',async()=>{
 const pool=fakePool({adminCount:2,memberRole:'provider_operator'});
 await withServer(pool,async url=>{
  const r=await fetch(url+'/portal/members/'+ACCESS,{method:'DELETE'});assert.equal(r.status,200);
  const update=pool.calls.find(x=>/UPDATE provider_user_access/.test(x.sql));assert.match(update.sql,/status = 'revoked'/);
  assert.ok(pool.calls.some(x=>/provider.membership.revoked/.test(x.sql)));
 });
});


test('cross-provider membership identifier is not accessible and lookup is scoped to the authenticated provider',async()=>{
 const pool=fakePool({missing:true});
 await withServer(pool,async url=>{
  const r=await fetch(url+'/portal/members/'+ACCESS,{method:'DELETE'});
  assert.equal(r.status,404);
  const lookup=pool.calls.find(x=>/FROM provider_user_access WHERE id/.test(x.sql));
  assert.deepEqual(lookup.args,[ACCESS,PROVIDER]);
  assert.equal(pool.calls.some(x=>/UPDATE provider_user_access/.test(x.sql)),false);
 });
});
test('role changes reject a membership belonging to another provider without mutation',async()=>{
 const pool=fakePool({missing:true});
 await withServer(pool,async url=>{
  const r=await fetch(url+'/portal/members/'+ACCESS+'/role',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({role:'provider_admin'})});
  assert.equal(r.status,404);
  const lookup=pool.calls.find(x=>/FROM provider_user_access WHERE id/.test(x.sql));
  assert.deepEqual(lookup.args,[ACCESS,PROVIDER]);
  assert.equal(pool.calls.some(x=>/UPDATE provider_user_access/.test(x.sql)),false);
 });
});

test('membership role changes and revocations fail closed if the provider is no longer verified',async()=>{
 for(const method of ['PATCH','DELETE']){
  const pool=fakePool({providerVerified:false,memberRole:'provider_operator'});
  await withServer(pool,async url=>{
   const r=await fetch(url+'/portal/members/'+ACCESS+(method==='PATCH'?'/role':''),{method,headers:{'content-type':'application/json'},...(method==='PATCH'?{body:JSON.stringify({role:'provider_admin'})}:{})});
   assert.equal(r.status,409);
   assert.match((await r.json()).error,/non è più verificata/);
   assert.equal(pool.calls.some(x=>/UPDATE provider_user_access/.test(x.sql)),false);
  });
 }
});
