import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classifyFailure,clearPending,loadPending,MAX_AGE_MS,PENDING_KEY,savePending,type KV,type PendingMess} from '../src/components/messQueue.ts';
const memory=():KV&{m:Map<string,string>}=>{const m=new Map<string,string>();return {m,getItem:k=>m.get(k)??null,setItem:(k,v)=>void m.set(k,v),removeItem:k=>void m.delete(k)}};
const rec=(over:Partial<PendingMess>={}):PendingMess=>({meal:'dinner',id:'evt_0123456789abcdef',again:false,at:1_000_000,scope:'anna.mess@example.com',...over});
test('a saved announcement survives a reload and keeps the same request id',()=>{
 const s=memory();savePending(s,rec());
 const r=loadPending(s,'anna.mess@example.com',1_000_000+60_000);
 assert.equal(r.pending?.id,'evt_0123456789abcdef');assert.equal(r.pending?.meal,'dinner');assert.equal(r.expired,null);
});
test('records past ten minutes are discarded and reported, never resent',()=>{
 const s=memory();savePending(s,rec());
 const r=loadPending(s,'anna.mess@example.com',1_000_000+MAX_AGE_MS+1);
 assert.equal(r.pending,null);assert.equal(r.expired?.meal,'dinner');assert.equal(s.m.has(PENDING_KEY),false);
 savePending(s,rec());assert.ok(loadPending(s,'anna.mess@example.com',1_000_000+MAX_AGE_MS).pending);
});
test('another account or hostel never inherits a pending announcement',()=>{
 const s=memory();savePending(s,rec());
 const r=loadPending(s,'ktm.mess@example.com',1_000_100);
 assert.equal(r.pending,null);assert.equal(s.m.has(PENDING_KEY),false);
});
test('corrupt, tampered or future-dated records are discarded safely',()=>{
 for(const bad of ['{','null','{"meal":"lunch"}',JSON.stringify(rec({meal:'snack'})),JSON.stringify(rec({id:'x'})),JSON.stringify(rec({at:9_999_999_999}))]){
  const s=memory();s.setItem(PENDING_KEY,bad);
  assert.equal(loadPending(s,'anna.mess@example.com',1_000_100).pending,null);assert.equal(s.m.has(PENDING_KEY),false);
 }
});
test('unavailable storage never throws',()=>{
 const broken:KV={getItem(){throw new Error('blocked')},setItem(){throw new Error('blocked')},removeItem(){throw new Error('blocked')}};
 assert.doesNotThrow(()=>savePending(broken,rec()));assert.doesNotThrow(()=>clearPending(broken));
 assert.deepEqual(loadPending(broken,'a',1),{pending:null,expired:null});
});
test('failures: offline and server errors retry, a repeat needs a person, everything else is permanent',()=>{
 assert.equal(classifyFailure({}),'retry');assert.equal(classifyFailure({status:503,code:'error'}),'retry');assert.equal(classifyFailure({status:429,code:'rate'}),'retry');
 assert.equal(classifyFailure({status:409,code:'confirm_again'}),'confirm');
 for(const status of [400,401,403,404,409])assert.equal(classifyFailure({status,code:'event_conflict'}),'drop');
});
