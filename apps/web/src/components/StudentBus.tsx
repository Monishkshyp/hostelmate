import { useState } from 'react';
import { api,useLive } from '../api';
import { Icon,Empty } from './Shell';
import { busChip,clockLabel,closedCopy,kindLabel } from './busData';

export function StudentBus({onMessage}:{onMessage:(m:string)=>void}){
 const {data,error,reload}=useLive<any>('/api/transport/mine');
 const [day,setDay]=useState(0),[busy,setBusy]=useState(false);
 if(!data)return <p className="mute">{error??'Loading buses…'}</p>;
 const d=data.days[day];
 const act=async(fn:()=>Promise<unknown>,ok:string)=>{if(busy)return;setBusy(true);onMessage('');try{await fn();onMessage(ok);await reload()}catch(e:any){onMessage(e.message)}finally{setBusy(false)}};
 return <>
  <h1>College bus</h1>
  <p className="mute small">Every bus drops you at {data.hostel??'your hostel'}. Reserve one seat a day; you can switch or cancel until {data.cutoffMinutes} minutes before the bus leaves. The transport in-charge confirms extra buses.</p>
  <div className="bus-days" role="tablist">{data.days.map((x:any,i:number)=><button key={x.date} role="tab" aria-selected={i===day} className={i===day?'on':''} onClick={()=>setDay(i)}>{x.label}</button>)}</div>
  {error&&<p className="status-banner error-banner">Connection interrupted. Showing the last loaded buses.</p>}
  {!d.trips.length?<Empty title="No buses listed" copy="Check again later."/>:d.trips.map((t:any)=>{
   const chip=busChip(t),hasOther=d.trips.some((x:any)=>x.mine&&x.id!==t.id);
   return <section key={t.id} className={`bus-card ${t.mine?'mine':''}`} aria-label={`${clockLabel(t.time)} bus`}>
    <div className="bus-top"><div><strong className="bus-time">{clockLabel(t.time)}</strong>{t.delayMinutes>0&&<span className="bus-new"> → {clockLabel(t.time,t.delayMinutes)}</span>}<small>{kindLabel(t.kind)}</small></div><span className={`bus-chip ${chip.tone}`}>{chip.text}</span></div>
    <p className="bus-meta"><Icon name="students"/>{t.booked} booked · {t.seatsLeft} seats left{t.kind==='extra'&&t.status==='open'?` · runs if ${t.minRiders} students book`:''}</p>
    {t.note&&<p className="bus-note">{t.note}</p>}
    {t.mine?<div className="bus-mine"><Icon name="check"/><span>Seat reserved · drop at {t.mine.hostel}{t.status==='open'?' · awaiting confirmation':''}</span></div>:null}
    {<div className="row" style={{gap:8,flexWrap:'wrap'}}>
     {t.bookable&&!t.mine&&<button className="primary" disabled={busy} onClick={()=>void act(()=>api('POST','/api/transport/book',{tripId:t.id}),hasOther?'Seat moved to this bus.':'Seat reserved.')}>{hasOther?'Switch to this bus':'Reserve seat'}</button>}
     {t.mine?.canCancel&&<button disabled={busy} onClick={()=>void act(()=>api('POST','/api/transport/cancel',{tripId:t.id}),'Seat cancelled.')}>Cancel seat</button>}
    </div>}
    {!t.bookable&&!t.mine&&<p className="small mute">{closedCopy[t.closedReason]??''}</p>}
    {!t.bookable&&t.mine&&!t.mine.canCancel&&<p className="small mute">{closedCopy[t.closedReason]??''} Ask the transport in-charge for changes.</p>}
   </section>})}
 </>;
}

/** One-line summary for the student home screen. */
export function busToday(data:any){
 const today=data?.days?.[0];const t=today?.trips?.find((x:any)=>x.mine);
 return t?{id:t.id,time:t.time,destination:t.mine.hostel,chip:busChip(t),delay:t.delayMinutes}:null;
}
