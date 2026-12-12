import { useEffect,useRef,useState } from 'react';
import { api,fmt,requestId,useLive } from '../api';
import type { Me } from '../App';
import { Shell,Row,Empty } from '../components/Shell';
import { Inbox,useInbox } from '../components/Inbox';
import { classifyFailure,clearPending,loadPending,savePending } from '../components/messQueue';
import { PushPanel } from '../components/PushPanel';
export function Mess({me,signOut}:{me:Me;signOut:()=>void}){
 const {data,error,reload}=useLive<any>('/api/mess/dashboard'),inbox=useInbox(),unread=(inbox.data?.items??[]).filter((n:any)=>!n.read&&n.visible).length;
 const [tab,setTab]=useState('home'),[detail,setDetail]=useState<string|null>(null),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState<string|null>(null),[request,setRequest]=useState<{meal:string;id:string}|null>(null),[fix,setFix]=useState<{id:string}|null>(null),fixIds=useRef<Record<string,string>>({});
 const store=()=>{try{return window.localStorage}catch{return null}},scope=me.email,flight=useRef(false);
 const label=(meal:string)=>meal[0].toUpperCase()+meal.slice(1);
 // One announcement at a time. The record is saved before the request, so closing or reloading the app cannot lose it,
 // and the unchanged request id means a retry can never announce twice.
 const deliver=async(meal:string,id:string,again:boolean,at:number,background=false)=>{
  if(flight.current)return;flight.current=true;setBusy(true);if(!background)setMsg('');
  const kv=store();if(kv)savePending(kv,{meal,id,again,at,scope});setRequest({meal,id});
  try{const r=await api('POST','/api/mess/announce',{meal,clientId:id,confirmAgain:again});if(kv)clearPending(kv);setMsg(`${label(meal)} announced to ${r.recipients??'your hostel’s'} students.`);setConfirm(null);setRequest(null);await reload()}
  catch(e:any){const k=classifyFailure(e);
   if(k==='confirm'){if(kv)clearPending(kv);setConfirm(meal);setRequest(null);if(background)setMsg(`${label(meal)} was already announced in the last ten minutes. Send again?`)}
   else if(k==='drop'){if(kv)clearPending(kv);setRequest(null);setMsg(`${e.message} The ${meal} announcement was not sent.`)}
   else setMsg(`${label(meal)} is not confirmed yet. It is saved on this phone and will be retried automatically for up to ten minutes; it will not be sent twice.`)}
  finally{flight.current=false;setBusy(false)}};
 const send=(meal:string,again=false)=>{if(busy||flight.current)return;void deliver(meal,request?.meal===meal?request.id:requestId(),again,Date.now())};
 // Resume after a reload or reopening the app, and when the connection returns.
 const resume=()=>{const kv=store();if(!kv||flight.current)return;const {pending,expired}=loadPending(kv,scope,Date.now());
  if(expired)setMsg(`The saved ${expired.meal} announcement was too old to send automatically. Check the meal and send again if needed.`);
  if(pending)void deliver(pending.meal,pending.id,pending.again,pending.at,true)};
 useEffect(()=>{resume();window.addEventListener('online',resume);const t=setInterval(resume,30_000);return()=>{window.removeEventListener('online',resume);clearInterval(t)}},[]);
 // A correction keeps the original in history. The same request id is reused for the same choice, so a retry cannot notify twice.
 const correct=async(n:any,kind:'correct'|'withdraw',meal?:string)=>{
  if(busy||flight.current)return;const key=`${n.id}:${kind}:${meal??''}`;fixIds.current[key]??=requestId();flight.current=true;setBusy(true);setMsg('');
  try{const r=await api('POST',`/api/mess/announcements/${n.id}/correct`,{kind,meal,clientId:fixIds.current[key]});setMsg(kind==='withdraw'?`Notice withdrawn. ${r.recipients??''} students were told to ignore it.`:`Correction sent to ${r.recipients??'your hostel’s'} students.`);setFix(null);await reload()}
  catch(e:any){setMsg(classifyFailure(e)==='retry'?'Not confirmed yet. Check your connection and tap again; it will not be sent twice.':e.message)}
  finally{flight.current=false;setBusy(false)}};
 const renderContent=(page:string,openedDetail:string|null)=><>
 {msg&&<p className="status-banner" role="status">{msg}</p>}{error&&<p className="status-banner error-banner">Connection interrupted. Sending needs a connection; retrying the same announcement will not duplicate it.</p>}
 {!data?<p className="mute">Loading mess…</p>:openedDetail?<><h1>Mess account</h1><dl className="facts"><div><dt>Assigned hostel</dt><dd>{data.hostel}</dd></div><div><dt>Email</dt><dd>{me.email}</dd></div></dl><p className="panel small mute">Announcements go only to students currently assigned to this hostel. Hostel transfers will update recipients through the college roster sync when that feature is connected.</p><PushPanel role="mess" onMessage={setMsg}/><button onClick={signOut} className="block">Sign out</button></>:page==='inbox'?<Inbox inbox={inbox} onMessage={setMsg}/>:<><div className="greeting">{data.hostel} mess<small>Notify your hostel when serving starts</small></div>
 {page==='home'||page==='services'?<><div className="section-title"><h2>Start serving</h2><span>Your assigned hostel</span></div>{['breakfast','lunch','dinner'].map(meal=>{const last=data.announcements.find((n:any)=>n.meal===meal&&n.kind!=='withdraw'&&!n.supersededBy);return <Row key={meal} notice icon={meal==='breakfast'?'sun':meal==='dinner'?'moon':'meal'} title={busy&&request?.meal===meal?'Sending…':`Start ${meal}`} sub={last?`Last announced ${fmt(last.at)}`:'Not announced in the last two days'} onClick={()=>{if(!busy)void send(meal)}}/>})}{confirm&&<div className="panel"><h2>Send {confirm} again?</h2><p className="small mute">It was announced in the last ten minutes.</p><div className="row" style={{marginTop:12}}><button className="primary" disabled={busy} onClick={()=>send(confirm,true)}>Send again</button><button onClick={()=>{setConfirm(null);setRequest(null)}}>Cancel</button></div></div>}</>:null}
 <div className="section-title"><h2>History</h2><span>Today & yesterday</span></div>{!data.announcements.length?<Empty title="Ready for the next meal" copy="Start serving to send your first announcement to students."/>:data.announcements.map((n:any)=>{
   const title=n.kind==='withdraw'?`${label(n.meal)} notice withdrawn`:n.kind==='correct'?`Corrected: ${label(n.meal)} is ready`:`${label(n.meal)} started`;
   const live=!n.supersededBy&&n.kind!=='withdraw'&&Date.now()-+new Date(n.at)<(data.correctionWindowMinutes??180)*60_000;
   return <div key={n.id}><Row icon={n.meal==='dinner'?'moon':'sun'} title={title} sub={`${fmt(n.at)} · ${data.hostel}${n.supersededBy?' · later corrected or withdrawn':''}`}/>
    {live&&(fix?.id===n.id?<div className="panel"><p className="small">Students will get a new notice asking them to ignore the earlier one.</p><div className="row" style={{marginTop:8,flexWrap:'wrap'}}>{['breakfast','lunch','dinner'].filter(m=>m!==n.meal).map(m=><button key={m} disabled={busy} onClick={()=>void correct(n,'correct',m)}>Actually {m}</button>)}<button disabled={busy} onClick={()=>void correct(n,'withdraw')}>Withdraw notice</button><button onClick={()=>setFix(null)}>Cancel</button></div></div>
     :<button className="link" onClick={()=>setFix({id:n.id})}>Sent by mistake? Correct or withdraw</button>)}</div>})}
 </>}
 </>;
 return <Shell tab={tab} tabs={['home','activity','services','inbox']} onTab={t=>{setTab(t);setMsg('')}} title="Mess" profile="MS" onProfile={()=>setDetail('Mess account')} detail={detail} onBack={()=>setDetail(null)} unread={unread} renderPage={page=>renderContent(page,null)}>
 {detail?renderContent(tab,detail):null}
 </Shell>
}
