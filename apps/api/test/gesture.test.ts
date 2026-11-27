import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pageTarget,dockTarget,boundedPosition} from '../../web/src/components/gesture.ts';

test('paused page drags settle by distance and return when short',()=>{
 assert.equal(pageTarget(1,-70,390,0,4),1);
 assert.equal(pageTarget(1,-110,390,0,4),2);
 assert.equal(pageTarget(2,110,390,0,4),1);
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
test('dock dragging selects the neighbour after 35 percent without requiring exact icon alignment',()=>{
 assert.equal(dockTarget(0,.30,4),0);
 assert.equal(dockTarget(0,.45,4),1);
 assert.equal(dockTarget(2,1.55,4),1);
 assert.equal(dockTarget(0,2.8,4),3);
 assert.equal(dockTarget(3,5,4),3);
});
