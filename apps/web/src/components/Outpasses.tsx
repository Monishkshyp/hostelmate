import {useEffect,useState} from 'react';
import {api,fmt,time,requestId,useLive} from '../api';
import {Empty,Row} from './Shell';
import './outpasses.css';

export interface Outpass {
 id:string;studentId:string;studentName?:string;roll?:string;hostelId:string;room:string;
 contactPhone:string;destination:string;purpose:string;companionName:string|null;companionPhone:string|null;
 plannedOut:string;plannedIn:string;status:'created'|'departed'|'returned'|'cancelled'|'expired';
 createdAt:string;departedAt:string|null;returnedAt:string|null;late:boolean;overdue:boolean;
}
const labels={created:'Ready for gate',departed:'Outpass',returned:'Returned',cancelled:'Cancelled',expired:'Expired'};
export function OutpassCard({pass,guard=false}:{pass:Outpass;guard?:boolean}){
 return <article className="panel outpass-card">
  <div className="row between"><h2>{guard?pass.studentName:pass.destination}</h2><span className={`badge ${pass.status==='returned'?'green':'grey'}`}>{labels[pass.status]}</span></div>
  {guard&&<p className="small mute">Room {pass.room} · {pass.roll} · {pass.destination}</p>}
  {pass.overdue&&<p className="outpass-warning" role="status">Planned return time has passed. Follow up with the student.</p>}
  {pass.late&&<p className="outpass-warning">Return after 9 PM · Guard follow-up</p>}
  <dl className="facts"><div><dt>Planned departure</dt><dd>{fmt(pass.plannedOut)}</dd></div><div><dt>Planned return</dt><dd>{fmt(pass.plannedIn)}</dd></div>
  {pass.departedAt&&<div><dt>Verified departure</dt><dd>{fmt(pass.departedAt)}</dd></div>}
  {pass.returnedAt&&<div><dt>Outpass check-in</dt><dd>{fmt(pass.returnedAt)}</dd></div>}</dl>
  {pass.status==='created'&&<p className="small mute">Not marked outside. Verify and record departure at the gate during the planned window, by 7:30 PM.</p>}
  <details className="outpass-details"><summary>Outpass details</summary><dl className="facts"><div><dt>Purpose</dt><dd>{pass.purpose}</dd></div><div><dt>Contact</dt><dd>{guard?<a href={`tel:${pass.contactPhone}`}>{pass.contactPhone}</a>:pass.contactPhone}</dd></div>
  {pass.companionName&&<><div><dt>Accompanying person</dt><dd>{pass.companionName}</dd></div><div><dt>Their contact</dt><dd>{pass.companionPhone}</dd></div></>}
  <div><dt>Created</dt><dd>{fmt(pass.createdAt)}</dd></div></dl></details>
 </article>;
}
const newDraft=(day:string)=>({clientId:requestId(),day,timeOut:'',timeIn:'',contactPhone:'',destination:'',purpose:'',companionName:'',companionPhone:''});
export function StudentOutpasses({day,email}:{day:string;email:string}){
 const {data,error,reload}=useLive<{now:string;items:Outpass[]}>('/api/student/outpasses');
 const storageKey=`hostelmate:outpass-draft:${email}`;
 const [draft,setDraft]=useState(()=>{try{const saved=JSON.parse(sessionStorage.getItem(storageKey)??'null');return saved&&typeof saved.clientId==='string'?{...newDraft(day),...saved}:newDraft(day)}catch{return newDraft(day)}});
 const [busy,setBusy]=useState(false),[msg,setMsg]=useState(''),[cancel,setCancel]=useState(false);
 useEffect(()=>{try{sessionStorage.setItem(storageKey,JSON.stringify(draft))}catch{}},[draft,storageKey]);
 const field=(key:keyof typeof draft,value:string)=>setDraft({...draft,[key]:value,clientId:requestId()});
 const open=data?.items.find(p=>p.status==='created'||p.status==='departed');
 const submit=async(e:React.FormEvent<HTMLFormElement>)=>{
  e.preventDefault();if(busy)return;const values=new FormData(e.currentTarget);const body={...draft,...Object.fromEntries(values),clientId:draft.clientId,timeOut:String(values.get('timeOut')??'').slice(0,5),timeIn:String(values.get('timeIn')??'').slice(0,5)};setDraft(body);setBusy(true);setMsg('');
  try{await api('POST','/api/student/outpasses',body);setDraft(newDraft(day));setMsg('Outpass created. Verify departure at the gate; no movement has been recorded yet.');await reload()}
  catch(e:any){setMsg(e.message??'Creation is not confirmed. Reconnect and retry with these details.');await reload()}
  finally{setBusy(false)}
 };
 const cancelPass=async()=>{
  if(!open||busy)return;setBusy(true);setMsg('');
  try{await api('POST',`/api/student/outpasses/${open.id}/cancel`,{});setCancel(false);setMsg('Outpass cancelled. Its history is retained.');await reload()}catch(e:any){setMsg(e.message)}finally{setBusy(false)}
 };
 return <>
  <h1>Outpasses</h1><p className="mute">For personal trips outside college. Daily college departure and formal leave are separate.</p>
  {msg&&<p className="status-banner" role="status">{msg}</p>}
  {error&&<p className="status-banner error-banner">Connection interrupted. The displayed information may be out of date; new requests need the server.</p>}
  {!data?<p className="mute">Loading your outpasses…</p>:<>
  {open?<><OutpassCard pass={open}/>{open.status==='created'&&(cancel?<div className="panel"><p>Cancel this unused outpass?</p><div className="row"><button disabled={busy} className="danger" onClick={cancelPass}>Cancel outpass</button><button disabled={busy} onClick={()=>setCancel(false)}>Keep it</button></div></div>:<button className="block" onClick={()=>setCancel(true)}>Cancel unused outpass</button>)}</>:<>
   <div className="section-title"><h2>Create outpass</h2><span>Return by 9 PM</span></div>
   <form className="outpass-form" onSubmit={submit}>
    <label>Contact number<input type="tel" autoComplete="tel" required maxLength={20} name="contactPhone" value={draft.contactPhone} onChange={e=>field('contactPhone',e.target.value)}/></label>
    <label>Place<input required maxLength={120} name="destination" value={draft.destination} onChange={e=>field('destination',e.target.value)}/></label>
    <label>Purpose<textarea required maxLength={500} name="purpose" value={draft.purpose} onChange={e=>field('purpose',e.target.value)}/></label>
    <label>Date<input type="date" required min={day} name="day" value={draft.day} onChange={e=>field('day',e.target.value)}/></label>
    <div className="outpass-times"><label>Time out<input type="time" required max="19:30" name="timeOut" value={draft.timeOut} onChange={e=>field('timeOut',e.target.value)}/></label><label>Time in<input type="time" required max="21:00" name="timeIn" value={draft.timeIn} onChange={e=>field('timeIn',e.target.value)}/></label></div>
    <label>Accompanying person <span className="mute">(optional)</span><input maxLength={100} name="companionName" value={draft.companionName} onChange={e=>field('companionName',e.target.value)}/></label>
    <label>Their contact number <span className="mute">(optional)</span><input type="tel" maxLength={20} name="companionPhone" value={draft.companionPhone} onChange={e=>field('companionPhone',e.target.value)}/></label>
    <p className="small mute">Same-day trips only. Verify departure at the gate during the planned window, no later than 7:30 PM. Late returns are recorded and flagged for the guard.</p>
    <button className="primary block" disabled={busy}>{busy?'Creating…':'Create outpass'}</button>
   </form></>}
  <div className="section-title"><h2>History</h2><span>Latest records</span></div>
  {data.items.filter(p=>p.id!==open?.id).map(p=><OutpassCard key={p.id} pass={p}/>)}
  {!data.items.some(p=>p.id!==open?.id)&&<Empty title="No past outpasses" copy="Returned, cancelled and expired outpasses will appear here."/>}
  </>}
 </>;
}
export function SecurityOutpasses({items,onStudent,initialFilter='Active'}:{items:Outpass[];onStudent:(id:string)=>void;initialFilter?:string}){
 const [filter,setFilter]=useState(initialFilter);
 const rows=items.filter(p=>filter==='Active'?p.status==='departed':filter==='Ready'?p.status==='created':!['created','departed'].includes(p.status));
 return <><h1>Outpasses</h1><p className="mute">Gate-verified personal trips. Active passes have their own return follow-up.</p>
 <div className="filters">{['Active','Ready','History'].map(f=><button key={f} className={filter===f?'selected':''} onClick={()=>setFilter(f)}>{f}</button>)}</div>
 {rows.map(p=><div key={p.id}><OutpassCard pass={p} guard/><button className="text-button" onClick={()=>onStudent(p.studentId)}>Open student details</button></div>)}
 {!rows.length&&<Empty title={`No ${filter.toLowerCase()} outpasses`} copy={filter==='Active'?'A pass becomes active only after departure is verified at the gate.':'Matching outpasses will appear here.'}/>}</>;
}
