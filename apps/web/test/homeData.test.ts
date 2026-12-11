import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateLabel, dayEntries, greetingFor, sourceFor, splitTime ,dayOptions,dayLabel,complaintChip,noticeCategory,istDayOf} from '../src/components/homeData.ts';

test('greeting follows Indian time, not the device time zone',()=>{
 assert.equal(greetingFor('2026-11-29T03:00:00Z'),'Good morning');   // 08:30 IST
 assert.equal(greetingFor('2026-11-29T08:00:00Z'),'Good afternoon'); // 13:30 IST
 assert.equal(greetingFor('2026-11-29T14:00:00Z'),'Good evening');   // 19:30 IST
 assert.equal(greetingFor('2026-11-29T17:00:00Z'),'Good night');     // 22:30 IST
 assert.equal(greetingFor('2026-11-29T20:00:00Z'),'Good night');     // 01:30 IST
 assert.equal(dateLabel('2026-11-29T17:00:00Z'),'Sunday 29 November');
});
test('notices map to readable sources',()=>{
 assert.equal(sourceFor('mess'),'Mess');assert.equal(sourceFor('parcel'),'Security');assert.equal(sourceFor('evening_reminder'),'Reminder');
 assert.equal(sourceFor('outpass_late'),'Outpass');assert.equal(sourceFor('complaint'),'Complaints');assert.equal(sourceFor('anything'),'Hostel');
});
test('Your day merges visible notices with gate events, newest first, limited to three',()=>{
 const notices=[{id:'a',kind:'mess',title:'Dinner is ready',body:'Now serving',createdAt:'2026-11-29T13:15:00Z',read:false,visible:true},{id:'b',kind:'evening_reminder',title:'Hidden',body:'',createdAt:'2026-11-29T14:00:00Z',read:false,visible:false},{id:'c',kind:'parcel',title:'Parcel',body:'At gate',createdAt:'2026-11-29T05:00:00Z',read:true,visible:true}];
 const events=[{id:'e1',action:'OUT_COLLEGE',occurredAt:'2026-11-29T03:00:00Z',verificationMethod:'PIN',flags:{}},{id:'e0',action:'IN_HOSTEL',occurredAt:'2026-11-28T15:00:00Z',verificationMethod:'PIN',flags:{reviewRequired:true}}];
 const out=dayEntries(notices,events,a=>`label:${a}`,3);
 // Mess notices stay in the Inbox only; they are not part of the day timeline.
 assert.deepEqual(out.map(e=>e.id),['n-c','e-e1','e-e0']);
 assert.ok(!out.some(e=>e.id==='n-a'));
 assert.equal(out[0].unread,false);assert.equal(out[1].title,'label:OUT_COLLEGE');assert.equal(out[1].fromNotice,false);
 assert.ok(!out.some(e=>e.title==='Hidden'));
 assert.equal(dayEntries([],events,String,3).find(e=>e.id==='e-e0')?.summary,'Needs staff review.');
});
test('clock text splits into time and period for the deadline display',()=>{
 assert.deepEqual(splitTime('8:30 pm'),{clock:'8:30',period:'PM'});assert.deepEqual(splitTime('20:30'),{clock:'20:30',period:''});
});

test('day picker lists today, the previous days, then older days that have records',()=>{
 const o=dayOptions('2026-11-30',[{day:'2026-11-30',count:2},{day:'2026-11-29',count:1},{day:'2026-11-10',count:4},{day:'2026-11-25',count:3}]);
 assert.deepEqual(o.slice(0,3).map(x=>x.label),['Today','Yesterday','Sat, 28 Nov']);
 assert.equal(o.length,8);assert.equal(o[7].day,'2026-11-10');assert.equal(o[7].count,4);
 assert.equal(o[1].count,1);assert.equal(o[2].count,0);assert.equal(o[5].count,3);
 assert.equal(dayLabel('2026-03-01','2026-03-01'),'Today');assert.equal(dayLabel('2026-02-28','2026-03-01'),'Yesterday');
});

test('complaints appear in Your day with a status chip; their inbox notices are not repeated', () => {
  const now = '2026-11-30T05:00:00.000Z';
  const complaints = [
    { id: 'c1', title: 'Tap leaking', status: 'Submitted', createdAt: now, updatedAt: now, description: 'Drips', studentUpdate: null },
    { id: 'c2', title: 'Old fan', status: 'Resolved', createdAt: '2026-11-20T05:00:00.000Z', updatedAt: '2026-11-21T05:00:00.000Z', description: 'x' },
  ];
  const notices = [{ id: 'n1', kind: 'complaint', visible: true, title: 'Complaint received', body: 'b', createdAt: now, read: false }];
  const out = dayEntries(notices, [], a => a, 3, complaints, now);
  assert.equal(out.length, 1);
  assert.equal(out[0].complaint?.status, 'Submitted');
  assert.deepEqual(complaintChip('Submitted'), { label: 'Sent', tone: 'amber', live: true });
  assert.equal(complaintChip('Acknowledged').tone, 'green');
  assert.equal(complaintChip('Resolved').live, false);
});

test('every notice kind maps to a labelled, coloured category the inbox can show', () => {
  assert.deepEqual(noticeCategory('complaint'), { label: 'Complaint', tone: 'blue', icon: 'chat' });
  assert.equal(noticeCategory('mess').label, 'Mess');
  assert.equal(noticeCategory('parcel').label, 'Parcel');
  assert.equal(noticeCategory('declaration').label, 'Staying back');
  assert.equal(noticeCategory('outpass_overdue').label, 'Outpass');
  assert.equal(noticeCategory('morning_reminder').label, 'Reminder');
  assert.equal(noticeCategory('something_new').label, 'Update');
  assert.equal(istDayOf('2026-11-29T19:00:00Z'), '2026-11-30');
});
