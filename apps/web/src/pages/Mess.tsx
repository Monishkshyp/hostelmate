import { useState } from 'react';
import { api,fmt,requestId,useLive } from '../api';
import type { Me } from '../App';
import { Shell,Row,Empty } from '../components/Shell';
import { Inbox,useInbox } from '../components/Inbox';
export function Mess({me,signOut}:{me:Me;signOut:()=>void}){
 const {data,error,reload}=useLive<any>('/api/mess/dashboard'),inbox=useInbox();
 const [tab,setTab]=useState('home'),[detail,setDetail]=useState<string|null>(null),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState<string|null>(null),[request,setRequest]=useState<{meal:string;id:string}|null>(null);
 const send=async(meal:string,again=false)=>{if(busy)return;setBusy(true);setMsg('');const id=request?.meal===meal?request.id:requestId();setRequest({meal,id});try{const r=await api('POST','/api/mess/announce',{meal,clientId:id,confirmAgain:again});setMsg(`${meal[0].toUpperCase()+meal.slice(1)} announced to ${r.recipients??'your hostel’s'} students.`);setConfirm(null);setRequest(null);await reload()}catch(e:any){if(e.code==='confirm_again')setConfirm(meal);else setMsg(`${e.message} Your announcement has not been confirmed. Retry when connected.`)}finally{setBusy(false)}};
 const renderContent=(page:string,openedDetail:string|null)=><>
 {msg&&<p className="status-banner" role="status">{msg}</p>}{error&&<p className="status-banner error-banner">Connection interrupted. Sending needs a connection; retrying the same announcement will not duplicate it.</p>}
 {!data?<p className="mute">Loading mess…</p>:openedDetail?<><h1>Mess account</h1><dl className="facts"><div><dt>Assigned hostel</dt><dd>{data.hostel}</dd></div><div><dt>Email</dt><dd>{me.email}</dd></div></dl><p className="panel small mute">Announcements go only to students currently assigned to this hostel. Hostel transfers will update recipients through the college roster sync when that feature is connected.</p><button onClick={signOut} className="block">Sign out</button></>:page==='inbox'?<Inbox inbox={inbox} onMessage={setMsg}/>:<><div className="greeting">{data.hostel} mess<small>Notify your hostel when serving starts</small></div>
 {page==='home'||page==='services'?<><div className="section-title"><h2>Start serving</h2><span>Your assigned hostel</span></div>{['breakfast','lunch','dinner'].map(meal=>{const last=data.announcements.find((n:any)=>n.meal===meal);return <Row key={meal} notice icon={meal==='breakfast'?'sun':meal==='dinner'?'moon':'meal'} title={busy&&request?.meal===meal?'Sending…':`Start ${meal}`} sub={last?`Last announced ${fmt(last.at)}`:'Not announced in the last two days'} onClick={()=>{if(!busy)void send(meal)}}/>})}{confirm&&<div className="panel"><h2>Send {confirm} again?</h2><p className="small mute">It was announced in the last ten minutes.</p><div className="row" style={{marginTop:12}}><button className="primary" disabled={busy} onClick={()=>send(confirm,true)}>Send again</button><button onClick={()=>{setConfirm(null);setRequest(null)}}>Cancel</button></div></div>}</>:null}
 <div className="section-title"><h2>Announcement history</h2><span>Today & yesterday</span></div>{!data.announcements.length?<Empty title="Ready for the next meal" copy="Start serving to send your first announcement to students."/>:data.announcements.map((n:any)=><Row key={n.id} icon={n.meal==='dinner'?'moon':'sun'} title={`${n.meal[0].toUpperCase()+n.meal.slice(1)} started`} sub={`${fmt(n.at)} · ${data.hostel}`}/>)}
 </>}
 </>;
 return <Shell tab={tab} tabs={['home','activity','services','inbox']} onTab={t=>{setTab(t);setMsg('')}} title="Mess" profile="MS" onProfile={()=>setDetail('Mess account')} detail={detail} onBack={()=>setDetail(null)} renderPage={page=>renderContent(page,null)}>
 {detail?renderContent(tab,detail):null}
 </Shell>
}
