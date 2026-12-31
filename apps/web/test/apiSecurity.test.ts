import {test} from 'node:test';
import assert from 'node:assert/strict';
import {api,ApiError} from '../src/api.ts';
test('browser acquires CSRF proofs, refreshes once after session rotation and never blindly retries failed writes',async t=>{
 const original=globalThis.fetch;let proofs=0,writes=0,mode='rotate';const seen:string[]=[];
 globalThis.fetch=async(input,options)=>{
  if(input==='/api/auth/csrf'){proofs++;return Response.json({token:'proof-'+proofs});}
  writes++;seen.push((options?.headers as Record<string,string>)['X-CSRF-Token']);
  if(mode==='rotate'&&writes===1)return Response.json({error:'csrf_invalid',message:'refresh'},{status:403});
  if(mode==='stalled-body')return new Response(new ReadableStream({start(controller){options?.signal?.addEventListener('abort',()=>controller.error(new DOMException('Request timed out','AbortError')),{once:true});}}));
  if(mode==='network')throw new TypeError('Network failed');
  if(mode==='failure')return Response.json({error:'internal_error',message:'Try again'},{status:500});
  if(mode==='csrf')return Response.json({error:'csrf_invalid',message:'refresh'},{status:403});
  return Response.json({ok:true});
 };
 try{
  assert.deepEqual(await api('POST','/api/fixture',{value:1}),{ok:true});assert.deepEqual(seen,['proof-1','proof-2']);assert.equal(proofs,2);
  mode='network';let before=writes;await assert.rejects(api('POST','/api/fixture',{}),TypeError);assert.equal(writes-before,1);
  mode='failure';before=writes;await assert.rejects(api('POST','/api/fixture',{}),ApiError);assert.equal(writes-before,1);
  mode='csrf';before=writes;await assert.rejects(api('POST','/api/fixture',{}),ApiError);assert.equal(writes-before,2);
  mode='stalled-body';t.mock.timers.enable({apis:['setTimeout']});const stalled=api('GET','/api/fixture');const rejected=assert.rejects(stalled,{name:'AbortError'});await Promise.resolve();await Promise.resolve();t.mock.timers.tick(15001);await rejected;t.mock.timers.reset();
 }finally{globalThis.fetch=original;}
});
test('sign-in waits and tries again when the server is busy, but only where that is safe',async t=>{
 const original=globalThis.fetch,realTimeout=globalThis.setTimeout;let calls=0,busyFor=2,error='auth_busy';const waits:number[]=[];
 t.after(()=>{globalThis.fetch=original;globalThis.setTimeout=realTimeout;});
 globalThis.setTimeout=((fn:()=>void,ms:number)=>{if(ms===15000)return realTimeout(fn,ms);waits.push(ms);return realTimeout(fn,0);}) as typeof setTimeout;
 globalThis.fetch=async input=>{
  if(input==='/api/auth/csrf')return Response.json({token:'proof'});
  return ++calls<=busyFor?Response.json({error,message:'Sign-in is busy. Try again shortly.'},{status:503}):Response.json({ok:true});
 };
 assert.deepEqual(await api('POST','/api/auth/login',{}),{ok:true});assert.equal(calls,3);
 assert.ok(waits[0]>=1000&&waits[0]<=2000&&waits[1]>=2000&&waits[1]<=4000,'waits grow');
 calls=0;busyFor=99;await assert.rejects(api('POST','/api/auth/login',{}),(e:ApiError)=>e.code==='auth_busy');assert.equal(calls,4,'gives up after three more tries');
 calls=0;await assert.rejects(api('POST','/api/auth/mfa/password',{}),ApiError);assert.equal(calls,1,'other requests are never repeated');
 calls=0;error='email_unavailable';await assert.rejects(api('POST','/api/auth/login',{}),ApiError);assert.equal(calls,1,'other failures are never repeated');
});
