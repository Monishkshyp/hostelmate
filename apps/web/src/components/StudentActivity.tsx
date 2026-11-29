import { useState } from 'react';
import { actionLabel,fmt,useLive } from '../api';
import { Empty,Icon,Row } from './Shell';
import { dayLabel,dayOptions } from './homeData';
type Activity={today:string;day:string;days:{day:string;count:number}[];events:any[]};
export function StudentActivity(){
 const [day,setDay]=useState<string|null>(null),[open,setOpen]=useState(false);
 const {data,error}=useLive<Activity>(`/api/student/activity${day?`?day=${day}`:''}`);
 const today=data?.today,selected=data?.day??day??'';
 const options=data&&today?dayOptions(today,data.days):[];
 const choose=(d:string)=>{setDay(d===today?null:d);setOpen(false)};
 return <>
  <h1>Activity</h1>
  {error&&<p className="status-banner error-banner">Connection interrupted. Displaying the last loaded data.</p>}
  <div className="day-picker">
   <button type="button" className="day-trigger" aria-haspopup="listbox" aria-expanded={open} onClick={()=>setOpen(!open)} disabled={!data}><span>{data?dayLabel(selected,today!):'Loading…'}</span><Icon name="down"/></button>
   {open&&<ul className="day-list" role="listbox" aria-label="Choose a day">{options.map(o=><li key={o.day} role="presentation"><button type="button" role="option" aria-selected={o.day===selected} className={o.day===selected?'on':''} onClick={()=>choose(o.day)}><span>{o.label}</span><small>{o.count?`${o.count} record${o.count===1?'':'s'}`:'No records'}</small></button></li>)}</ul>}
  </div>
  {data&&!data.events.length&&<Empty title={selected===today?'Nothing recorded yet today':'No gate activity on this day'} copy={selected===today?'Departures and returns recorded at your hostel gate appear here.':'Pick another day to see its gate records.'}/>}
  {data?.events.map((e:any)=><Row key={e.id} icon={['OUT_COLLEGE','OUTPASS_DEPARTURE'].includes(e.action)?'out':'in'} title={actionLabel(e.action)} sub={`${fmt(e.occurredAt)} · ${e.verificationMethod}${e.flags.reviewRequired?' · Needs staff review':''}`}><small>Received {fmt(e.receivedAt)}</small></Row>)}
 </>;
}
