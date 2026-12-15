import {test} from 'node:test';
import assert from 'node:assert/strict';
import {viewportLayout} from '../src/viewport.ts';

test('portrait restores CSS height and zero top despite stale landscape viewport metrics',()=>{
 assert.deepEqual(viewportLayout(852,393,100,1,false),{height:'100dvh',top:'0px'});
 assert.deepEqual(viewportLayout(393,393,0,1,false),{height:'100dvh',top:'0px'});
 assert.deepEqual(viewportLayout(852,852,0,1,false),{height:'100dvh',top:'0px'});
});
test('keyboard fitting is restricted to focused editing and resets after blur',()=>{
 assert.deepEqual(viewportLayout(852,480,120,1,true),{height:'480px',top:'120px'});
 assert.deepEqual(viewportLayout(852,480,120,1,false),{height:'100dvh',top:'0px'});
 assert.deepEqual(viewportLayout(852,820,32,1,true),{height:'100dvh',top:'0px'});
});
test('pinch zoom never resizes the layout or adds a keyboard offset',()=>{
 assert.deepEqual(viewportLayout(852,426,150,2,true),{height:'100dvh',top:'0px'});
});
