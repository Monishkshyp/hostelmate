import {test} from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {GateUnlock} from '../src/components/GateUnlock.tsx';
import {unlockGate} from '../src/components/gateUnlockAction.ts';

test('guard unlock control is labelled, available on duty, disabled off duty, and handles no assigned gate',()=>{
 const gates=[{id:'anna-gate-1',name:'Anna main gate'}],render=(onDuty:boolean,items=gates)=>renderToStaticMarkup(React.createElement(GateUnlock,{gates:items,onDuty,onUnlocked:()=>{}}));
 const active=render(true);assert.match(active,/Anna main gate/);assert.match(active,/Room or roll number \(optional\)/);assert.match(active,/>Unlock gate<\/button>/);assert.doesNotMatch(active,/disabled/);
 const inactive=render(false);assert.match(inactive,/Start duty/);assert.match(inactive,/<button[^>]*disabled=""/);
 assert.match(render(true,[]),/No gates are assigned/);assert.doesNotMatch(render(true,[]),/<button/);
});
test('guard unlock action sends a CSRF-protected request, optional trimmed identifier, and propagates server refusal',async()=>{
 const original=globalThis.fetch,writes:Array<{url:string;body:unknown}>=[];let refuse=false;
 globalThis.fetch=async(input,options)=>{
  if(input==='/api/auth/csrf')return Response.json({token:'unlock-proof'});
  assert.equal((options?.headers as Record<string,string>)['X-CSRF-Token'],'unlock-proof');
  writes.push({url:String(input),body:JSON.parse(String(options?.body))});
  return refuse?Response.json({error:'not_on_duty',message:'This phone is not on duty.'},{status:403}):Response.json({ok:true});
 };
 try{
  await assert.rejects(unlockGate('anna-gate-1','102',false),/Start duty/);assert.equal(writes.length,0);
  await unlockGate('anna-gate-1',' 102 ',true);await unlockGate('anna-gate-1',' ',true);
  assert.deepEqual(writes,[{url:'/api/security/gates/anna-gate-1/unlock',body:{identifier:'102'}},{url:'/api/security/gates/anna-gate-1/unlock',body:{}}]);
  refuse=true;await assert.rejects(unlockGate('anna-gate-1','102',true),/not on duty/);assert.equal(writes.length,3,'a server refusal must not be retried or reported as success');
 }finally{globalThis.fetch=original;}
});
