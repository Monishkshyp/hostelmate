import { useState } from 'react';
import { api,useLive } from '../api';
import type { Me } from '../App';
import { Shell,Icon,Empty } from '../components/Shell';
import { busChip,clockLabel,kindLabel } from '../components/busData';
import { dateLabel,greetingFor } from '../components/homeData';

export function Transport({me,signOut}:{me:Me;signOut:()=>void}){
 const {data,error,reload}=useLive<any>('/api/transport/board');
 const [tab,setTab]=useState('home'),[detail,setDetail]=useState<string|null>(null),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false),[day,setDay]=useState(0);
 const [ask,setAsk]=useState<{id:string;kind:'cancel'|'delay'|'limits'}|null>(null),[reason,setReason]=useState(''),[minutes,setMinutes]=useState('15'),[cap,setCap]=useState('50'),[min,setMin]=useState('0'),[open,setOpen]=useState<string|null>(null),[hostel,setHostel]=useState('all');
 const run=async(path:string,body:unknown,ok:string)=>{if(busy)return;setBusy(true);setMsg('');try{const r:any=await api('POST',path,body??{});setMsg(r?.notified!==undefined?`${ok} ${r.notified} student${r.notified===1?'':'s'} notified.`:ok);setAsk(null);setReason('');await reload()}catch(e:any){setMsg(e.message)}finally{setBusy(false)}};
 const d=data?.days?.[day];
 const countOf=(t:any)=>hostel==='all'?t.count:(t.byHostel.find((h:any)=>h.hostelId===hostel)?.count??0);
 const hostelName=hostel==='all'?'All hostels':(data?.hostels?.find((h:any)=>h.id===hostel)?.name??'');
 const total=(data?.days?.[0]?.trips??[]).reduce((n:number,t:any)=>n+(t.status==='cancelled'?0:countOf(t)),0);
 const renderContent=(page:string,opened:string|null)=><>
  {msg&&<p className="status-banner" role="status">{msg}</p>}{error&&<p className="status-banner error-banner">Connection interrupted. Showing the last loaded data.</p>}
  {!data?<p className="mute">Loading buses…</p>:opened?<><h1>Account</h1><dl className="facts"><div><dt>Role</dt><dd>Transport in-charge</dd></div><div><dt>Email</dt><dd>{me.email}</dd></div></dl><p className="panel small mute">You see the booked students for each bus and can confirm, delay, cancel, mark departure and arrival. Students are notified of every change.</p><button onClick={signOut} className="block">Sign out</button></>:<>
   <p className="date-line">{dateLabel(data.now)}</p>
   <div className="greeting">{greetingFor(data.now)}.<small>Transport in-charge · {total} seat{total===1?'':'s'} booked today{hostel==='all'?'':` · ${hostelName}`}</small></div>
   <label htmlFor="bus-hostel" className="small mute">Show students from</label>
   <select id="bus-hostel" className="bus-filter" value={hostel} onChange={e=>setHostel(e.target.value)}><option value="all">All hostels</option>{data.hostels.map((h:any)=><option key={h.id} value={h.id}>{h.name}</option>)}</select>
   <div className="bus-days" role="tablist">{data.days.map((x:any,i:number)=><button key={x.date} role="tab" aria-selected={i===day} className={i===day?'on':''} onClick={()=>{setDay(i);setAsk(null)}}>{x.label}</button>)}</div>
   {d.trips.map((t:any)=>{
    const shown=countOf(t),riders=hostel==='all'?t.riders:t.riders.filter((r:any)=>r.hostelId===hostel),chip=busChip(t),over=t.count>=t.capacity,live=['open','confirmed'].includes(t.status),pct=Math.min(100,Math.round(100*t.count/t.capacity)),need=t.minRiders?Math.min(100,Math.round(100*t.minRiders/t.capacity)):0,asking=ask&&ask.id===t.id?ask.kind:null;
    return <section key={t.id} className={`bus-card staff ${t.status}`} aria-label={`${clockLabel(t.time)} bus`}>
     <div className="bus-top"><div><strong className="bus-time">{clockLabel(t.time)}</strong>{t.delayMinutes>0&&<span className="bus-new"> → {clockLabel(t.time,t.delayMinutes)}</span>}<small>{kindLabel(t.kind)}</small></div><span className={`bus-chip ${chip.tone}`}>{chip.text}</span></div>
     <div className="bus-count"><strong>{shown}</strong><span>{hostel==='all'?`of ${t.capacity} seats${t.minRiders?` · extra bus needs ${t.minRiders}`:''}`:`from ${hostelName} · ${t.count} of ${t.capacity} on the bus`}</span></div>
     <div className="bus-bar" aria-hidden="true"><i style={{width:pct+'%'}} className={over?'full':t.enough?'enough':''}/>{need>0&&<b style={{left:need+'%'}}/>}</div>
     {t.kind==='extra'&&t.status==='open'&&<p className={`bus-demand ${t.enough?'yes':''}`}>{t.enough?'Enough students have booked. Confirm to run this bus.':`${t.minRiders-t.count} more needed to reach the minimum.`}</p>}
     {t.note&&<p className="bus-note">{t.note}</p>}
     {hostel==='all'&&t.count>0&&<div className="bus-dests">{t.byHostel.filter((x:any)=>x.count>0).map((x:any)=><button key={x.hostelId} onClick={()=>setHostel(x.hostelId)}><Icon name="home"/>{x.hostel}<b>{x.count}</b></button>)}</div>}
     {live&&!asking&&<div className="bus-actions">
      {t.status==='open'&&<button className="primary" disabled={busy} onClick={()=>void run(`/api/transport/trips/${t.id}/confirm`,{},'Bus confirmed.')}>Confirm bus</button>}
      {t.status==='confirmed'&&<button className="primary" disabled={busy} onClick={()=>void run(`/api/transport/trips/${t.id}/depart`,{},'Marked as left.')}>Bus has left</button>}
      <button disabled={busy} onClick={()=>{setAsk({id:t.id,kind:'delay'});setMinutes(String(t.delayMinutes||15));setReason(t.note??'')}}>Delay</button>
      <button disabled={busy} onClick={()=>{setAsk({id:t.id,kind:'limits'});setCap(String(t.capacity));setMin(String(t.minRiders))}}>Seats</button>
      <button className="danger" disabled={busy} onClick={()=>{setAsk({id:t.id,kind:'cancel'});setReason('')}}>Cancel bus</button></div>}
     {t.status==='departed'&&<div className="bus-actions"><button className="primary" disabled={busy} onClick={()=>void run(`/api/transport/trips/${t.id}/arrive`,{},'Marked as arrived.')}>Bus has arrived</button></div>}
     {asking==='cancel'&&<div className="panel"><h2>Cancel the {clockLabel(t.time)} bus?</h2><p className="small mute">{t.count} student{t.count===1?'':'s'} will be told and can book another bus.</p><label htmlFor={`r-${t.id}`}>Reason (shown to students)</label><input id={`r-${t.id}`} maxLength={200} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Optional"/><div className="row" style={{gap:8,marginTop:12}}><button className="danger" disabled={busy} onClick={()=>void run(`/api/transport/trips/${t.id}/cancel`,{note:reason},'Bus cancelled.')}>Cancel bus</button><button onClick={()=>setAsk(null)}>Keep it</button></div></div>}
     {asking==='delay'&&<div className="panel"><h2>Delay the {clockLabel(t.time)} bus</h2><div className="bus-chips">{[10,20,30,45].map(m=><button key={m} className={String(m)===minutes?'on':''} onClick={()=>setMinutes(String(m))}>{m} min</button>)}<button className={minutes==='0'?'on':''} onClick={()=>setMinutes('0')}>On time</button></div><label htmlFor={`n-${t.id}`}>Note for students</label><input id={`n-${t.id}`} maxLength={200} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Optional"/><div className="row" style={{gap:8,marginTop:12}}><button className="primary" disabled={busy} onClick={()=>void run(`/api/transport/trips/${t.id}/delay`,{minutes:Number(minutes),note:reason},'Update sent.')}>Send update</button><button onClick={()=>setAsk(null)}>Back</button></div></div>}
     {asking==='limits'&&<div className="panel"><h2>Seats for the {clockLabel(t.time)} bus</h2><label htmlFor={`c-${t.id}`}>Seats on the bus</label><input id={`c-${t.id}`} inputMode="numeric" value={cap} onChange={e=>setCap(e.target.value.replace(/\D/g,''))}/><label htmlFor={`m-${t.id}`}>Minimum students to run (extra bus)</label><input id={`m-${t.id}`} inputMode="numeric" value={min} onChange={e=>setMin(e.target.value.replace(/\D/g,''))}/><div className="row" style={{gap:8,marginTop:12}}><button className="primary" disabled={busy} onClick={()=>void run(`/api/transport/trips/${t.id}/limits`,{capacity:Number(cap),minRiders:Number(min)},'Saved.')}>Save</button><button onClick={()=>setAsk(null)}>Back</button></div></div>}
     <button className="bus-riders" aria-expanded={open===t.id} onClick={()=>setOpen(open===t.id?null:t.id)}><Icon name="students"/>Riders ({riders.length}){hostel==='all'?'':` · ${hostelName}`}<Icon name="down"/></button>
     {open===t.id&&(!riders.length?<p className="small mute">No bookings yet.</p>:<ul className="bus-list">{riders.map((r:any)=><li key={r.requestId}><span><strong>{r.name}</strong><small>{r.roll}{r.room?` · Room ${r.room}`:''}</small></span><em>{r.hostel}</em>{live&&<button className="link" disabled={busy} onClick={()=>void run(`/api/transport/requests/${r.requestId}/remove`,{},'Seat removed.')}>Remove</button>}</li>)}</ul>)}
    </section>})}
   {!d.trips.length&&<Empty title="No buses" copy="Nothing is listed for this day."/>}
  </>}
 </>;
 return <Shell tab={tab} tabs={['home']} onTab={t=>{setTab(t);setMsg('')}} title="Transport" profile="TR" onProfile={()=>setDetail('Account')} detail={detail} onBack={()=>setDetail(null)} unread={0} renderPage={page=>renderContent(page,null)}>
  {detail?renderContent(tab,detail):null}
 </Shell>
}
