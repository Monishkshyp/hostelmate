import {test} from 'node:test';
import assert from 'node:assert/strict';
import {api,ApiError} from '../src/api.ts';
test('browser acquires CSRF proofs, refreshes once after session rotation and never blindly retries failed writes',async()=>{
 const original=globalThis.fetch;let proofs=0,writes=0,mode='rotate';const seen:string[]=[];
 globalThis.fetch=async(input,options)=>{
  if(input==='/api/auth/csrf'){proofs++;return Response.json({token:'proof-'+proofs});}
  writes++;seen.push((options?.headers as Record<string,string>)['X-CSRF-Token']);
  if(mode==='rotate'&&writes===1)return Response.json({error:'csrf_invalid',message:'refresh'},{status:403});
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
 }finally{globalThis.fetch=original;}
});
