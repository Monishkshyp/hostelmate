import {test} from 'node:test';
import assert from 'node:assert/strict';
import {activityReporter} from '../src/sessionActivity.ts';

test('only visible trusted interactions send a throttled session activity report',async()=>{
 let now=0,visible=true,hits=0;
 const report=activityReporter(async()=>{hits++;},()=>now,()=>visible);
 report({isTrusted:false});assert.equal(hits,0);
 visible=false;report({isTrusted:true});assert.equal(hits,0);
 visible=true;report({isTrusted:true});assert.equal(hits,1);
 now=59_999;report({isTrusted:true});assert.equal(hits,1);
 now=60_000;report({isTrusted:true});assert.equal(hits,2);
 now=3600_000;assert.equal(hits,2); // Time/polling alone never schedules another report.
});
test('failed activity reporting does not create a background retry loop',async()=>{
 let hits=0;
 const report=activityReporter(async()=>{hits++;throw new Error('Offline');},()=>0,()=>true);
 report({isTrusted:true});await Promise.resolve();await Promise.resolve();report({isTrusted:true});assert.equal(hits,1);
});
