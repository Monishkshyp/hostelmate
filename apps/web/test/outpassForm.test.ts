import {test} from 'node:test';
import assert from 'node:assert/strict';
import {departureClosed,outpassDay,validateOutpass} from '../src/components/outpassForm.ts';
const fields={day:'2026-11-27',timeOut:'17:00',timeIn:'21:00',contactPhone:'0000000000',destination:'Demo town',purpose:'Shopping',companionName:'',companionPhone:''};
test('late-night submission always explains the cutoff and a future-date booking remains valid',()=>{
 const now='2026-11-27T23:35:00+05:30';
 const errors=validateOutpass({...fields,timeOut:'23:35',timeIn:'23:35'},now);
 assert.match(errors.day!,/closed at 7:30 PM/);assert.match(errors.timeOut!,/7:30 PM/);assert.match(errors.timeIn!,/9 PM/);
 assert.deepEqual(validateOutpass({...fields,day:'2026-11-28'},now),{});
 assert.equal(departureClosed(fields.day,'2026-11-27T19:30:00+05:30'),false);
 assert.equal(departureClosed(fields.day,'2026-11-27T19:30:01+05:30'),true);
 assert.equal(outpassDay('2026-11-27T19:00:00Z'),'2026-11-28');
});
test('missing, impossible and backwards form values have specific field errors before a request',()=>{
 const now='2026-11-27T16:00:00+05:30';
 const missing=validateOutpass({...fields,contactPhone:'',destination:' ',purpose:' ',day:'',timeOut:'',timeIn:''},now);
 for(const field of ['contactPhone','destination','purpose','day','timeOut','timeIn'])assert.ok(missing[field as keyof typeof missing]);
 assert.match(validateOutpass({...fields,day:'2026-02-30'},now).day!,/valid date/);
 assert.match(validateOutpass({...fields,timeIn:'17:00'},now).timeIn!,/after departure/);
 assert.match(validateOutpass({...fields,day:'2026-11-26'},now).day!,/today or a future/);
 assert.match(validateOutpass({...fields,timeOut:'12:00',timeIn:'15:00'},now).timeIn!,/not passed/);
});
test('optional companion details must form a valid pair; normal departure windows remain usable',()=>{
 const now='2026-11-27T16:00:00+05:30';
 assert.deepEqual(validateOutpass(fields,now),{});
 assert.match(validateOutpass({...fields,companionName:'Demo companion'},now).companionPhone!,/both/);
 assert.match(validateOutpass({...fields,companionPhone:'0000000000'},now).companionName!,/both/);
 assert.match(validateOutpass({...fields,companionName:'Demo companion',companionPhone:'123'},now).companionPhone!,/10–15/);
 assert.deepEqual(validateOutpass({...fields,companionName:'Demo companion',companionPhone:'+00 0000 0000 00'},now),{});
});

test('3:14 PM is rejected at 3:17 PM, including when a previously valid draft becomes stale',()=>{
 const form={...fields,day:'2026-11-28',timeOut:'15:14'};
 assert.deepEqual(validateOutpass(form,'2026-11-28T15:13:00+05:30'),{});
 assert.match(validateOutpass(form,'2026-11-28T15:17:00+05:30').timeOut!,/already passed/);
 assert.match(validateOutpass({...form,timeOut:'15:17'},'2026-11-28T15:17:01+05:30').timeOut!,/already passed/);
 assert.deepEqual(validateOutpass({...form,timeOut:'15:18'},'2026-11-28T15:17:00+05:30'),{});
 assert.deepEqual(validateOutpass({...form,day:'2026-11-29'},'2026-11-28T15:17:00+05:30'),{});
});
