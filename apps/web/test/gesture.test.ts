import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pageTarget,dockTarget,boundedPosition,captureLossCancels,dockCompactState,dragVelocity,settleDuration,pageSpring} from '../src/components/gesture.ts';

test('paused page drags settle by distance and return when short',()=>{
 assert.equal(pageTarget(1,-70,390,0,4),1);
 assert.equal(pageTarget(1,-210,390,0,4),2);
 assert.equal(pageTarget(2,210,390,0,4),1);
 assert.equal(pageTarget(2,0,390,0,4),2);
});
test('deliberate flicks, reversals and screen edges have bounded outcomes',()=>{
 assert.equal(pageTarget(1,-25,390,-.6,4),2);
 assert.equal(pageTarget(1,-150,390,.6,4),1);
 assert.equal(pageTarget(1,-10,390,-.9,4),1);
 assert.equal(pageTarget(0,180,390,.8,4),0);
 assert.equal(pageTarget(3,-180,390,-.8,4),3);
 assert.equal(boundedPosition(-200,390,4),-200);
 assert.ok(boundedPosition(200,390,4)>0&&boundedPosition(200,390,4)<50);
 assert.ok(boundedPosition(-1400,390,4)<-1170&&boundedPosition(-1400,390,4)>-1220);
});
test('paused partial drags return and deliberate flicks complete',()=>{
 assert.equal(pageTarget(1,-80,390,0,4),1);
 assert.equal(pageTarget(1,-22,390,-.4,4),2);
 assert.equal(pageTarget(1,-10,390,-.9,4),1);
 assert.equal(pageTarget(1,-100,390,.6,4),1);
});
test('settling near a destination takes less time than travelling a whole page',()=>{
 assert.ok(settleDuration(25,390)<110);
 assert.equal(settleDuration(390,390),190);
 assert.equal(settleDuration(-390,390),190);
 assert.equal(settleDuration(900,390),190);
});
test('dock dragging selects the neighbour after 35 percent without requiring exact icon alignment',()=>{
 assert.equal(dockTarget(0,.30,4),0);
 assert.equal(dockTarget(0,.45,4),1);
 assert.equal(dockTarget(2,1.55,4),1);
 assert.equal(dockTarget(0,2.8,4),3);
 assert.equal(dockTarget(3,5,4),3);
});

test('implicit touch capture transferred from a card to the pager must not cancel the swipe',()=>{
 const pager={},card={};let activeId:number|undefined=41;
 // iOS touch: pointerdown on card -> implicit capture -> horizontal lock -> pager takes capture.
 // The card emits lostpointercapture and bubbles to the pager. Previously this cleared activeId.
 if(captureLossCancels(card,pager,41,activeId,true))activeId=undefined;
 assert.equal(activeId,41,'child capture loss must leave the current touch active');
 assert.equal(pageTarget(0,-210,390,0,4),1,'the same held touch can finish on the next page');
});
test('dock icon capture transfers do not cancel, but losing the actual owner does',()=>{
 const dock={},icon={};
 assert.equal(captureLossCancels(icon,dock,8,8,true),false);
 assert.equal(captureLossCancels(dock,dock,8,8,true),false);
 assert.equal(captureLossCancels(dock,dock,8,8,false),true);
 assert.equal(captureLossCancels(dock,dock,9,8,false),false);
 assert.equal(captureLossCancels(dock,dock,8,undefined,false),false);
});

test('bottom-bar collapses on a real scroll down and ignores the end-of-page bounce',()=>{
 const max=1000;
 let s=dockCompactState(false,0,0,0,max);
 s=dockCompactState(s.compact,200,s.y,s.anchor,max);assert.equal(s.compact,true);
 s=dockCompactState(s.compact,1000,s.y,s.anchor,max);assert.equal(s.compact,true);
 // iOS rubber band: positions beyond the end, then settling back to the end
 for(const raw of [1030,1080,1120,1060,1010,1000,1000]){s=dockCompactState(s.compact,raw,s.y,s.anchor,max);assert.equal(s.compact,true,'bounce at '+raw)}
 // small wobble near the end is still ignored
 for(const raw of [995,990,1000]){s=dockCompactState(s.compact,raw,s.y,s.anchor,max);assert.equal(s.compact,true,'wobble at '+raw)}
 // a deliberate scroll up expands it
 s=dockCompactState(s.compact,940,s.y,s.anchor,max);assert.equal(s.compact,false);
});

test('bottom-bar: top bounce keeps it expanded, small scroll-ups keep it collapsed',()=>{
 const max=1000;
 let s=dockCompactState(true,300,250,300,max);assert.equal(s.compact,true);
 s=dockCompactState(s.compact,280,s.y,s.anchor,max);assert.equal(s.compact,true,'20px up is not enough');
 s=dockCompactState(s.compact,255,s.y,s.anchor,max);assert.equal(s.compact,false,'45px up expands');
 s=dockCompactState(true,-60,300,300,max);assert.equal(s.compact,false,'pulling past the top expands');
 const short=dockCompactState(false,15,0,0,10);assert.equal(short.compact,false,'page shorter than the screen never collapses');
});


test('a held touch discards old velocity and builds fresh flick speed on movement',()=>{
 assert.equal(dragVelocity(-.8,0,500),0);
 const first=dragVelocity(-.8,-8,500);
 const resumed=dragVelocity(first,-12,16);
 assert.equal(pageTarget(1,-25,390,resumed,4),2);
 assert.equal(dragVelocity(.7,10,0),.7);
 assert.equal(dragVelocity(-.8,8,500),0,'idle time cannot preserve the previous direction');
});


test('page motion starts at the held position with continuous release velocity and no overshoot',()=>{
 const start=-180,target=-390,v=-.8;
 const initial=pageSpring(start,target,v,0);
 assert.equal(initial.position,start);
 assert.ok(Math.abs(initial.velocity-v)<1e-9);
 let last=start;
 for(let t=0;t<=600;t+=8){
  const s=pageSpring(start,target,v,t);
  assert.ok(s.position<=last+1e-9);
  assert.ok(s.position>=target);
  last=s.position;
 }
 assert.ok(Math.abs(last-target)<.001);
});
test('a return spring and interrupted trajectory stay continuous',()=>{
 const midway=pageSpring(0,-390,-1,70);
 assert.equal(pageSpring(midway.position,0,midway.velocity,0).position,midway.position);
 assert.ok(Math.abs(pageSpring(midway.position,0,midway.velocity,600).position)<.001);
 for(const v of [-20,20]){
  const end=pageSpring(-380,-390,v,600);
  assert.ok(Math.abs(end.position+390)<.001);
 }
});
