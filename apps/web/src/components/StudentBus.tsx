import { useState } from 'react';
import { api,useLive } from '../api';
import { Icon,Empty } from './Shell';
import { busChip,clockLabel,closedCopy,kindLabel } from './busData';

export function StudentBus({onMessage}:{onMessage:(m:string)=>void}){
 const {data,error,reload}=useLive<any>('/api/transport/mine');
 const [day,setDay]=useState(0),[busy,setBusy]=useState(false),[pick,setPick]=useState<string|null>(null),[dest,setDest]=useState('');
 if(!data)return <p className="mute">{error??'Loading buses…'}</p>;
 const d=data.days[day];
 const act=async(fn:()=>Promise<unknown>,ok:string)=>{setBusy(true);onMessage('');try{await fn();onMessage(ok);setPick(null);await reload()}catch(e:any){onMessage(e.message)}finally{setBusy(false)}};
 const book=(t:any)=>act(()=>api('POST','/api/transport/book',{tripId:t.id,destination:dest}),t.mine?'Your bus was updated.':'Seat booked.');
 return <>
  <h1>College bus</h1>
  <p className="mute small">Pick a bus and where you are going. You can change or cancel until {data.cutoffMinutes} minutes before it leaves. The transport in-charge confirms extra buses.</p>
  <div className="bus-days" role="tablist">{data.days.map((x:any,i:number)=><button key={x.date} role="tab" aria-selected={i===day} className={i===day?'on':''} onClick={()=>{setDay(i);setPick(null)}}>{x.label}</button>)}</div>
  {error&&<p className="status-banner error-banner">Connection interrupted. Showing the last loaded buses.</p>}
  {!d.trips.length?<Empty title="No buses listed" copy="Check again later."/>:d.trips.map((t:any)=>{
   const chip=busChip(t),open=pick===t.id,mineOpen=!!t.mine;
   return <section key={t.id} className={`bus-card ${t.mine?'mine':''}`} aria-label={`${clockLabel(t.time)} bus`}>
    <div className="bus-top"><div><strong className="bus-time">{clockLabel(t.time)}</strong>{t.delayMinutes>0&&<span className="bus-new"> → {clockLabel(t.time,t.delayMinutes)}</span>}<small>{kindLabel(t.kind)}</small></div><span className={`bus-chip ${chip.tone}`}>{chip.text}</span></div>
    <p className="bus-meta"><Icon name="students"/>{t.booked} booked · {t.seatsLeft} seats left{t.kind==='extra'&&t.status==='open'?` · runs if ${t.minRiders} students book`:''}</p>
    {t.note&&<p className="bus-note">{t.note}</p>}
    {t.mine?<div className="bus-mine"><Icon name="check"/><span>Your seat · {t.mine.destination}{t.status==='open'?' · awaiting confirmation':''}</span></div>:null}
    {!open&&<div className="row" style={{gap:8,flexWrap:'wrap'}}>
     {t.bookable&&<button className="primary" disabled={busy} onClick={()=>{setPick(t.id);setDest(t.mine?.destination??'')}}>{mineOpen?'Change destination':'Book a seat'}</button>}
     {t.mine?.canCancel&&<button disabled={busy} onClick={()=>void act(()=>api('POST','/api/transport/cancel',{tripId:t.id}),'Seat cancelled.')}>Cancel seat</button>}
    </div>}
    {!t.bookable&&!t.mine&&<p className="small mute">{closedCopy[t.closedReason]??''}</p>}
    {!t.bookable&&t.mine&&!t.mine.canCancel&&<p className="small mute">{closedCopy[t.closedReason]??''} Ask the transport in-charge for changes.</p>}
    {open&&<div className="panel" style={{marginTop:10}}><label htmlFor={`d-${t.id}`}>Where are you going?</label>
     <select id={`d-${t.id}`} value={dest} onChange={e=>setDest(e.target.value)}><option value="">Choose a destination</option>{data.destinations.map((x:string)=><option key={x}>{x}</option>)}</select>
     <div className="row" style={{gap:8,marginTop:12}}><button className="primary" disabled={busy||!dest} onClick={()=>void book(t)}>{busy?'Saving…':'Save'}</button><button disabled={busy} onClick={()=>setPick(null)}>Back</button></div></div>}
   </section>})}
 </>;
}

/** One-line summary for the student home screen. */
export function busToday(data:any){
 const today=data?.days?.[0];const t=today?.trips?.find((x:any)=>x.mine);
 return t?{id:t.id,time:t.time,destination:t.mine.destination,chip:busChip(t),delay:t.delayMinutes}:null;
}
