import { useState } from 'react';
import { actionLabel,fmt,useLive } from '../api';
import { Empty,Icon,Row } from './Shell';
import { complaintChip,dayLabel,dayOptions } from './homeData';
type Activity={today:string;day:string;days:{day:string;count:number}[];events:any[];complaints?:any[]};
export function StudentActivity({onOpenComplaint}:{onOpenComplaint?:(id:string)=>void}){
 const [day,setDay]=useState<string|null>(null),[open,setOpen]=useState(false);
 const {data,error}=useLive<Activity>(`/api/student/activity${day?`?day=${day}`:''}`);
 const today=data?.today,selected=data?.day??day??'';
 const options=data&&today?dayOptions(today,data.days):[];
 const rows=data?[...data.events.map((e:any)=>({kind:'gate',at:e.occurredAt,e})),...(data.complaints??[]).map((c:any)=>({kind:'complaint',at:c.updatedAt,c}))].sort((a,b)=>+new Date(b.at)-+new Date(a.at)):[];
 const choose=(d:string)=>{setDay(d===today?null:d);setOpen(false)};
 return <>
  <h1>Activity</h1>
  {error&&<p className="status-banner error-banner">Connection interrupted. Displaying the last loaded data.</p>}
  <div className="day-picker">
   <button type="button" className="day-trigger" aria-haspopup="listbox" aria-expanded={open} onClick={()=>setOpen(!open)} disabled={!data}><span>{data?dayLabel(selected,today!):'Loading…'}</span><Icon name="down"/></button>
   {open&&<ul className="day-list" role="listbox" aria-label="Choose a day">{options.map(o=><li key={o.day} role="presentation"><button type="button" role="option" aria-selected={o.day===selected} className={o.day===selected?'on':''} onClick={()=>choose(o.day)}><span>{o.label}</span><small>{o.count?`${o.count} record${o.count===1?'':'s'}`:'No records'}</small></button></li>)}</ul>}
  </div>
  {data&&!rows.length&&<Empty title={selected===today?'Nothing recorded yet today':'No activity on this day'} copy={selected===today?'Gate records and acknowledged complaints appear here.':'Pick another day to see its records.'}/>}
  {rows.map((r:any)=>r.kind==='complaint'?<Row key={'c-'+r.c.id} icon="chat" title={r.c.title} sub={`${fmt(r.c.updatedAt)} · Complaint`} onClick={onOpenComplaint?()=>onOpenComplaint(r.c.id):undefined}>{(()=>{const k=complaintChip(r.c.status);return <span className={`cchip ${k.tone}`} role="status"><i className={k.live?'blink':''}/>{k.label}</span>})()}</Row>:<Row key={r.e.id} icon={['OUT_COLLEGE','OUTPASS_DEPARTURE'].includes(r.e.action)?'out':'in'} title={actionLabel(r.e.action)} sub={`${fmt(r.e.occurredAt)} · ${r.e.verificationMethod}${r.e.flags.reviewRequired?' · Needs staff review':''}`}><small>Received {fmt(r.e.receivedAt)}</small></Row>)}
 </>;
}
