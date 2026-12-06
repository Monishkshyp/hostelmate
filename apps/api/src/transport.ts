import type {Q} from './db.ts';
import {at,dayAt} from './daily.ts';

/**
 * College bus rules. Each bus drops students at their own hostel; there are no other stops.
 * Placeholders to confirm with the college are marked SAMPLE: capacity and the minimum riders for an extra bus.
 */
export const SLOTS=[
 {time:'16:00',kind:'regular' as const,capacity:50,minRiders:0},
 {time:'17:00',kind:'extra' as const,capacity:50,minRiders:15},
 {time:'19:00',kind:'extra' as const,capacity:50,minRiders:15},
];
export const CUTOFF_MINUTES=20;      // students may book, switch or cancel until 20 minutes before departure
export const MAX_DELAY_MINUTES=180;
export class TransportError extends Error{constructor(public status:number,public code:string,message:string){super(message);}}

const hhmm=(t:unknown)=>String(t).slice(0,5);
const dateOf=(d:unknown)=>d instanceof Date?d.toISOString().slice(0,10):String(d).slice(0,10);
export const tomorrowOf=(day:string)=>dayAt(new Date(+at(day,'12:00')+86400_000));
export const departure=(day:string,time:string,delay=0)=>new Date(+at(day,time)+delay*60_000);
const label=(time:string)=>{const [h,m]=time.split(':').map(Number);return `${h%12||12}:${String(m).padStart(2,'0')} ${h<12?'AM':'PM'}`;};
export const tripLabel=(time:string)=>`${label(time)} bus`;

/** Creates the standard slots for a day if missing. The regular bus is confirmed from the start. */
export async function ensureTrips(q:Q,day:string,now:Date){
 for(const s of SLOTS)await q.query(
  `INSERT INTO bus_trips(trip_date,departs,kind,status,capacity,min_riders,created_at,updated_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,$7) ON CONFLICT(trip_date,departs) DO NOTHING`,
  [day,s.time,s.kind,s.kind==='regular'?'confirmed':'open',s.capacity,s.minRiders,now.toISOString()]);
}

const TRIPS=`SELECT t.id,to_char(t.trip_date,'YYYY-MM-DD') trip_date,t.departs,t.kind,t.status,t.capacity,t.min_riders,t.delay_minutes,t.note,
  (SELECT count(*)::int FROM bus_requests r WHERE r.trip_id=t.id AND r.status='booked') booked FROM bus_trips t`;

export async function studentView(q:Q,studentId:string,day:string,now:Date){
 const days=[day,tomorrowOf(day)];
 for(const d of days)await ensureTrips(q,d,now);
 const out=[];
 for(const [i,d] of days.entries()){
  const trips=(await q.query(`${TRIPS} WHERE t.trip_date=$1 ORDER BY t.departs`,[d])).rows;
  const mine=(await q.query(`SELECT trip_id,destination FROM bus_requests WHERE student_id=$1 AND trip_date=$2 AND status='booked'`,[studentId,d])).rows[0];
  out.push({date:d,label:i===0?'Today':'Tomorrow',trips:trips.map(t=>{
   const time=hhmm(t.departs),locked=+now>=+departure(d,time)-CUTOFF_MINUTES*60_000,seatsLeft=Math.max(0,t.capacity-t.booked);
   const reason=['cancelled','departed','arrived'].includes(t.status)?t.status:locked?'cutoff':seatsLeft===0?'full':null;
   const isMine=mine?.trip_id===t.id;
   return {id:t.id,time,kind:t.kind,status:t.status,delayMinutes:t.delay_minutes,note:t.note,capacity:t.capacity,booked:t.booked,seatsLeft,minRiders:t.min_riders,
    bookable:!reason,closedReason:reason,mine:isMine?{hostel:mine.destination,canCancel:!locked&&!['cancelled','departed','arrived'].includes(t.status)}:null};
  })});
 }
 return {now:now.toISOString(),hostel:(await hostelOf(q,studentId))?.name??null,cutoffMinutes:CUTOFF_MINUTES,days:out};
}

const hostelOf=async(q:Q,studentId:string)=>(await q.query(`SELECT h.id,h.name FROM student_assignments sa JOIN hostels h ON h.id=sa.hostel_id WHERE sa.student_id=$1 AND sa.effective_to IS NULL`,[studentId])).rows[0] as {id:string;name:string}|undefined;

/** Reserve a seat (dropped at the student's own hostel), or move the day's seat to another bus. */
export async function book(q:Q,p:{studentId:string;tripId:string;now:Date}){
 const hostel=await hostelOf(q,p.studentId);
 if(!hostel)throw new TransportError(409,'no_hostel','You are not assigned to a hostel yet.');
 const trip=(await q.query("SELECT id,to_char(trip_date,'YYYY-MM-DD') trip_date,departs,kind,status,capacity,note FROM bus_trips WHERE id=$1 FOR UPDATE",[p.tripId])).rows[0];
 if(!trip)throw new TransportError(404,'not_found','That bus was not found.');
 const day=dayAt(p.now),date=dateOf(trip.trip_date),time=hhmm(trip.departs);
 if(date!==day&&date!==tomorrowOf(day))throw new TransportError(409,'date_closed','You can book today or tomorrow only.');
 if(['cancelled','departed','arrived'].includes(trip.status))throw new TransportError(409,'trip_closed','This bus is not taking bookings.');
 if(+p.now>=+departure(date,time)-CUTOFF_MINUTES*60_000)throw new TransportError(409,'cutoff',`Booking closed ${CUTOFF_MINUTES} minutes before departure.`);
 const existing=(await q.query(`SELECT r.id,r.trip_id,t.departs FROM bus_requests r JOIN bus_trips t ON t.id=r.trip_id WHERE r.student_id=$1 AND r.trip_date=$2 AND r.status='booked' FOR UPDATE OF r`,[p.studentId,date])).rows[0];
 if(existing){
  if(+p.now>=+departure(date,hhmm(existing.departs))-CUTOFF_MINUTES*60_000)throw new TransportError(409,'cutoff','Your current booking is locked; ask the transport in-charge to change it.');
  if(existing.trip_id===p.tripId)throw new TransportError(409,'already_booked','You already have a seat on this bus.');
 }
 const booked=(await q.query(`SELECT count(*)::int n FROM bus_requests WHERE trip_id=$1 AND status='booked'`,[p.tripId])).rows[0].n;
 if(booked>=trip.capacity)throw new TransportError(409,'full','This bus is full.');
 if(existing)await q.query(`UPDATE bus_requests SET status='cancelled',cancelled_by='student',cancelled_at=$1,updated_at=$1 WHERE id=$2`,[p.now.toISOString(),existing.id]);
 await q.query(`INSERT INTO bus_requests(trip_id,student_id,trip_date,destination,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$5)`,[p.tripId,p.studentId,date,hostel.name,p.now.toISOString()]);
 return {changed:!!existing};
}

export async function cancelOwn(q:Q,p:{studentId:string;tripId:string;now:Date}){
 const row=(await q.query(`SELECT r.id,to_char(t.trip_date,'YYYY-MM-DD') trip_date,t.departs,t.status FROM bus_requests r JOIN bus_trips t ON t.id=r.trip_id WHERE r.trip_id=$1 AND r.student_id=$2 AND r.status='booked' FOR UPDATE OF r`,[p.tripId,p.studentId])).rows[0];
 if(!row)throw new TransportError(404,'not_found','You have no booking on that bus.');
 if(+p.now>=+departure(dateOf(row.trip_date),hhmm(row.departs))-CUTOFF_MINUTES*60_000)throw new TransportError(409,'cutoff',`Cancellation closed ${CUTOFF_MINUTES} minutes before departure; ask the transport in-charge.`);
 await q.query(`UPDATE bus_requests SET status='cancelled',cancelled_by='student',cancelled_at=$1,updated_at=$1 WHERE id=$2`,[p.now.toISOString(),row.id]);
}

export async function board(q:Q,day:string,now:Date){
 const days=[day,tomorrowOf(day)];
 const hostels=(await q.query('SELECT id,name FROM hostels ORDER BY name')).rows as {id:string;name:string}[];
 for(const d of days)await ensureTrips(q,d,now);
 const out=[];
 for(const [i,d] of days.entries()){
  const trips=(await q.query(`${TRIPS} WHERE t.trip_date=$1 ORDER BY t.departs`,[d])).rows,list=[];
  for(const t of trips){
   const riders=(await q.query(`SELECT r.id,st.name,st.official_id roll,h.id hostel_id,coalesce(h.name,r.destination) hostel,sa.room FROM bus_requests r JOIN students st ON st.id=r.student_id
     LEFT JOIN student_assignments sa ON sa.student_id=st.id AND sa.effective_to IS NULL LEFT JOIN hostels h ON h.id=sa.hostel_id
     WHERE r.trip_id=$1 AND r.status='booked' ORDER BY h.name,st.name`,[t.id])).rows;
   const by=new Map<string,number>(hostels.map(h=>[h.id,0]));for(const r of riders)if(r.hostel_id)by.set(r.hostel_id,(by.get(r.hostel_id)??0)+1);
   list.push({id:t.id,time:hhmm(t.departs),kind:t.kind,status:t.status,delayMinutes:t.delay_minutes,note:t.note,capacity:t.capacity,minRiders:t.min_riders,count:t.booked,
    enough:t.booked>=t.min_riders,byHostel:hostels.map(h=>({hostelId:h.id,hostel:h.name,count:by.get(h.id)??0})),
    riders:riders.map(r=>({requestId:r.id,name:r.name,roll:r.roll,hostelId:r.hostel_id,hostel:r.hostel,room:r.room}))});
  }
  out.push({date:d,label:i===0?'Today':'Tomorrow',trips:list});
 }
 return {now:now.toISOString(),hostels,days:out};
}

export type TripAction='confirm'|'cancel'|'depart'|'arrive';
const NEXT:Record<TripAction,{from:string[];to:string}>={
 confirm:{from:['open'],to:'confirmed'},cancel:{from:['open','confirmed'],to:'cancelled'},
 depart:{from:['confirmed'],to:'departed'},arrive:{from:['departed'],to:'arrived'}};

/** Returns the booked students to notify and the message to send. */
export async function changeTrip(q:Q,p:{tripId:string;action:TripAction;note?:string|null;now:Date;accountId:string}){
 const trip=(await q.query("SELECT id,to_char(trip_date,'YYYY-MM-DD') trip_date,departs,kind,status,capacity,note FROM bus_trips WHERE id=$1 FOR UPDATE",[p.tripId])).rows[0];
 if(!trip)throw new TransportError(404,'not_found','That bus was not found.');
 const rule=NEXT[p.action];
 if(!rule)throw new TransportError(400,'bad_action','Unknown action.');
 if(!rule.from.includes(trip.status))throw new TransportError(409,'bad_state',`A ${trip.status} bus cannot be changed that way.`);
 const note=p.action==='cancel'?(p.note?.trim()||null):trip.note;
 await q.query('UPDATE bus_trips SET status=$1,note=$2,updated_at=$3,updated_by=$4 WHERE id=$5',[rule.to,note,p.now.toISOString(),p.accountId,p.tripId]);
 const students=(await q.query(`SELECT student_id FROM bus_requests WHERE trip_id=$1 AND status='booked'`,[p.tripId])).rows.map(r=>r.student_id as string);
 // A cancelled bus frees every rider to book another bus the same day.
 if(p.action==='cancel')await q.query(`UPDATE bus_requests SET status='cancelled',cancelled_by='trip',cancelled_at=$1,updated_at=$1 WHERE trip_id=$2 AND status='booked'`,[p.now.toISOString(),p.tripId]);
 const name=tripLabel(hhmm(trip.departs));
 const copy={
  confirm:{title:`${name} confirmed`,body:'The transport in-charge confirmed this bus. Your seat is booked.'},
  cancel:{title:`${name} cancelled`,body:`This bus will not run.${note?` Reason: ${note}`:''} You can book another bus today if one is open.`},
  depart:{title:`${name} has left`,body:'The bus has departed.'},
  arrive:{title:`${name} has arrived`,body:'The bus has arrived.'},
 }[p.action];
 return {students,date:dateOf(trip.trip_date),time:hhmm(trip.departs),...copy};
}

export async function delayTrip(q:Q,p:{tripId:string;minutes:number;note?:string|null;now:Date;accountId:string}){
 if(!Number.isInteger(p.minutes)||p.minutes<0||p.minutes>MAX_DELAY_MINUTES)throw new TransportError(400,'bad_delay',`Delay must be 0 to ${MAX_DELAY_MINUTES} minutes.`);
 const trip=(await q.query("SELECT id,to_char(trip_date,'YYYY-MM-DD') trip_date,departs,kind,status,capacity,note FROM bus_trips WHERE id=$1 FOR UPDATE",[p.tripId])).rows[0];
 if(!trip)throw new TransportError(404,'not_found','That bus was not found.');
 if(!['open','confirmed'].includes(trip.status))throw new TransportError(409,'bad_state','Only a bus that has not left can be delayed.');
 const note=p.note?.trim().slice(0,200)||null;
 await q.query('UPDATE bus_trips SET delay_minutes=$1,note=$2,updated_at=$3,updated_by=$4 WHERE id=$5',[p.minutes,note,p.now.toISOString(),p.accountId,p.tripId]);
 const students=(await q.query(`SELECT student_id FROM bus_requests WHERE trip_id=$1 AND status='booked'`,[p.tripId])).rows.map(r=>r.student_id as string);
 const time=hhmm(trip.departs),date=dateOf(trip.trip_date),name=tripLabel(time);
 const when=departure(date,time,p.minutes).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'numeric',minute:'2-digit'});
 return {students,date,time,title:p.minutes?`${name} delayed`:`${name} is on time`,body:p.minutes?`Now leaving about ${when} (${p.minutes} min late).${note?` ${note}`:''}`:'The delay is cleared; the bus leaves at its normal time.'};
}

export async function setLimits(q:Q,p:{tripId:string;capacity:number;minRiders:number;now:Date;accountId:string}){
 if(!Number.isInteger(p.capacity)||p.capacity<1||p.capacity>200||!Number.isInteger(p.minRiders)||p.minRiders<0||p.minRiders>200)throw new TransportError(400,'bad_limits','Check the seat and minimum numbers.');
 const trip=(await q.query('SELECT id,status FROM bus_trips WHERE id=$1 FOR UPDATE',[p.tripId])).rows[0];
 if(!trip)throw new TransportError(404,'not_found','That bus was not found.');
 const booked=(await q.query(`SELECT count(*)::int n FROM bus_requests WHERE trip_id=$1 AND status='booked'`,[p.tripId])).rows[0].n;
 if(p.capacity<booked)throw new TransportError(409,'below_booked',`${booked} seats are already booked.`);
 await q.query('UPDATE bus_trips SET capacity=$1,min_riders=$2,updated_at=$3,updated_by=$4 WHERE id=$5',[p.capacity,p.minRiders,p.now.toISOString(),p.accountId,p.tripId]);
}

export async function removeRider(q:Q,p:{requestId:string;now:Date}){
 const row=(await q.query(`SELECT r.id,r.student_id,to_char(t.trip_date,'YYYY-MM-DD') trip_date,t.departs FROM bus_requests r JOIN bus_trips t ON t.id=r.trip_id WHERE r.id=$1 AND r.status='booked' FOR UPDATE OF r`,[p.requestId])).rows[0];
 if(!row)throw new TransportError(404,'not_found','That booking was not found.');
 await q.query(`UPDATE bus_requests SET status='cancelled',cancelled_by='in-charge',cancelled_at=$1,updated_at=$1 WHERE id=$2`,[p.now.toISOString(),p.requestId]);
 const time=hhmm(row.departs);
 return {studentId:row.student_id as string,date:dateOf(row.trip_date),time,title:`Seat removed from ${tripLabel(time)}`,body:'The transport in-charge removed your seat. Contact them or book another bus if one is open.'};
}
