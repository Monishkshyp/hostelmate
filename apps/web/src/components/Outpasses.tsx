import {useEffect,useRef,useState} from 'react';
import {api,fmt,time,requestId,useLive} from '../api';
import {Empty,Row} from './Shell';
import './outpasses.css';
import {departureClosed,outpassDay,validateOutpass,type OutpassField,type OutpassErrors} from './outpassForm';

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
const fieldLabels:Record<OutpassField,string>={contactPhone:'Contact number',destination:'Place',purpose:'Purpose',day:'Date',timeOut:'Time out',timeIn:'Time in',companionName:'Accompanying person',companionPhone:'Their contact number'};
export function StudentOutpasses({day,email}:{day:string;email:string}){
 const {data,error,reload}=useLive<{now:string;items:Outpass[]}>('/api/student/outpasses');
 const storageKey=`hostelmate:outpass-draft:${email}`,form=useRef<HTMLFormElement>(null),inFlight=useRef(false);
 const [draft,setDraft]=useState(()=>{try{const saved=JSON.parse(sessionStorage.getItem(storageKey)??'null');const fresh=newDraft(day);if(!saved||typeof saved.clientId!=='string')return fresh;return Object.fromEntries(Object.entries(fresh).map(([k,v])=>[k,typeof saved[k]==='string'?saved[k]:v])) as typeof fresh;}catch{return newDraft(day)}});
 const [busy,setBusy]=useState(false),[msg,setMsg]=useState(''),[submitError,setSubmitError]=useState(''),[errors,setErrors]=useState<OutpassErrors>({}),[cancel,setCancel]=useState(false);
 useEffect(()=>{try{sessionStorage.setItem(storageKey,JSON.stringify(draft))}catch{}},[draft,storageKey]);
 // Safari's keyboard changes the drawable viewport after focus. Keep the active field in its scroller.
 useEffect(()=>{
  let frame=0;const reveal=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{const active=document.activeElement as HTMLElement|null;if(active&&form.current?.contains(active))active.scrollIntoView({block:'nearest',inline:'nearest'});});};
  form.current?.addEventListener('focusin',reveal);window.visualViewport?.addEventListener('resize',reveal);
  const current=form.current;return()=>{cancelAnimationFrame(frame);current?.removeEventListener('focusin',reveal);window.visualViewport?.removeEventListener('resize',reveal);};
 },[!!data,!!data?.items.find(p=>p.status==='created'||p.status==='departed')]);
 const field=(key:OutpassField,value:string)=>{setDraft(current=>current[key]===value?current:{...current,[key]:value,clientId:requestId()});setErrors({});setSubmitError('');setMsg('');};
 const focusField=(key:string)=>{const input=form.current?.elements.namedItem(key) as HTMLElement|null;input?.focus({preventScroll:true});input?.scrollIntoView({block:'nearest',inline:'nearest'});};
 const open=data?.items.find(p=>p.status==='created'||p.status==='departed');
 const submit=async(e:React.FormEvent<HTMLFormElement>)=>{
  e.preventDefault();if(inFlight.current||!data)return;
  const values=new FormData(e.currentTarget),body={...draft,...Object.fromEntries(values),clientId:draft.clientId,timeOut:String(values.get('timeOut')??'').slice(0,5),timeIn:String(values.get('timeIn')??'').slice(0,5),companionName:String(values.get('companionName')??'').trim(),companionPhone:String(values.get('companionPhone')??'').trim()};
  const invalid=validateOutpass(body,data.now);setDraft(body);setErrors(invalid);setSubmitError('');setMsg('');
  const first=Object.keys(invalid)[0];if(first){focusField(first);return;}
  inFlight.current=true;setBusy(true);let rejectedField:string|null=null;
  try{await api('POST','/api/student/outpasses',body);setDraft(newDraft(outpassDay(data.now)));setMsg('Outpass created. Verify departure at the gate; no movement has been recorded yet.');await reload();}
  catch(e:any){
   if(e.code==='departure_past'){
    setErrors({timeOut:e.message});
    rejectedField='timeOut';
   }else setSubmitError(e.message??'Creation is not confirmed. Reconnect and retry with these details.');
   await reload();
  }
  finally{inFlight.current=false;setBusy(false);if(rejectedField)requestAnimationFrame(()=>focusField(rejectedField!));}
 };
 const cancelPass=async()=>{
  if(!open||inFlight.current)return;inFlight.current=true;setBusy(true);setMsg('');setSubmitError('');
  try{await api('POST',`/api/student/outpasses/${open.id}/cancel`,{});setCancel(false);setMsg('Outpass cancelled. Its history is retained.');await reload();}catch(e:any){setSubmitError(e.message);}finally{inFlight.current=false;setBusy(false);}
 };
 const inputProps=(key:OutpassField)=>({id:`outpass-${key}`,name:key,'aria-invalid':errors[key]?true:undefined,'aria-describedby':errors[key]?`outpass-${key}-error`:undefined});
 const fieldError=(key:OutpassField)=>errors[key]&&<span className="outpass-field-error" id={`outpass-${key}-error`}>{errors[key]}</span>;
 return <>
  <h1>Outpasses</h1><p className="mute">For personal trips outside college. Daily college departure and formal leave are separate.</p>
  {msg&&<p className="status-banner" role="status">{msg}</p>}
  {error&&<p className="status-banner error-banner">Connection interrupted. The displayed information may be out of date; new requests need the server.</p>}
  {!data?<p className="mute">Loading your outpasses…</p>:<>
  {open?<><OutpassCard pass={open}/>{open.status==='created'&&(cancel?<div className="panel"><p>Cancel this unused outpass?</p><div className="row"><button disabled={busy} className="danger" onClick={cancelPass}>Cancel outpass</button><button disabled={busy} onClick={()=>setCancel(false)}>Keep it</button></div></div>:<button className="block" onClick={()=>setCancel(true)}>Cancel unused outpass</button>)}{submitError&&<p className="status-banner error-banner" role="alert">{submitError}</p>}</>:<>
   <div className="section-title"><h2>Create outpass</h2><span>Return by 9 PM</span></div>
   <form ref={form} className="outpass-form" noValidate onSubmit={submit} aria-busy={busy}>
    <fieldset disabled={busy}>
    <label htmlFor="outpass-contactPhone">Contact number<input {...inputProps('contactPhone')} type="tel" autoComplete="tel" required maxLength={20} value={draft.contactPhone} onChange={e=>field('contactPhone',e.target.value)}/>{fieldError('contactPhone')}</label>
    <label htmlFor="outpass-destination">Place<input {...inputProps('destination')} autoComplete="off" required maxLength={120} value={draft.destination} onChange={e=>field('destination',e.target.value)}/>{fieldError('destination')}</label>
    <label htmlFor="outpass-purpose">Purpose<textarea {...inputProps('purpose')} required maxLength={500} value={draft.purpose} onChange={e=>field('purpose',e.target.value)}/>{fieldError('purpose')}</label>
    <label htmlFor="outpass-day">Date<input {...inputProps('day')} type="date" required min={outpassDay(data.now)} value={draft.day} onInput={e=>field('day',e.currentTarget.value)} onChange={e=>field('day',e.target.value)}/>{fieldError('day')}</label>
    {departureClosed(draft.day,data.now)&&!errors.day&&<p className="outpass-field-error">Departures for this date have closed at 7:30 PM. Choose a future date.</p>}
    <div className="outpass-times">
     <label htmlFor="outpass-timeOut">Time out<input {...inputProps('timeOut')} type="time" required max="19:30" step="60" value={draft.timeOut} onInput={e=>field('timeOut',e.currentTarget.value)} onChange={e=>field('timeOut',e.target.value)}/>{fieldError('timeOut')}</label>
     <label htmlFor="outpass-timeIn">Time in<input {...inputProps('timeIn')} type="time" required max="21:00" step="60" value={draft.timeIn} onInput={e=>field('timeIn',e.currentTarget.value)} onChange={e=>field('timeIn',e.target.value)}/>{fieldError('timeIn')}</label>
    </div>
    <label htmlFor="outpass-companionName">Accompanying person <span className="mute">(optional)</span><input {...inputProps('companionName')} autoComplete="off" maxLength={100} value={draft.companionName} onChange={e=>field('companionName',e.target.value)}/>{fieldError('companionName')}</label>
    <label htmlFor="outpass-companionPhone">Their contact number <span className="mute">(optional)</span><input {...inputProps('companionPhone')} type="tel" autoComplete="off" maxLength={20} value={draft.companionPhone} onChange={e=>field('companionPhone',e.target.value)}/>{fieldError('companionPhone')}</label>
    <p className="small mute">Same-day trips only. Verify departure at the gate during the planned window, no later than 7:30 PM. Late returns are recorded and flagged for the guard.</p>
    </fieldset>
    {!!Object.keys(errors).length&&<div className="outpass-errors" role="alert"><strong>Check these details</strong>{(Object.keys(errors) as OutpassField[]).map(key=><button type="button" className="text-button" key={key} onClick={()=>focusField(key)}>{fieldLabels[key]}: {errors[key]}</button>)}</div>}
    {submitError&&<p className="status-banner error-banner" role="alert">{submitError}</p>}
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
