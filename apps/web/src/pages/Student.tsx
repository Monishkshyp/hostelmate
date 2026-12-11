import { useState } from 'react';
import { api,actionLabel,fmt,time,useLive } from '../api';
import type { Me } from '../App';
import { Shell,Row,Icon,Empty,Badge } from '../components/Shell';
import { DevMailbox } from '../components/DevMailbox';
import { StudentOutpasses } from '../components/Outpasses';
import { Inbox,useInbox } from '../components/Inbox';
import { StudentComplaints } from '../components/StudentComplaints';
import { StudentActivity } from '../components/StudentActivity';
import { StudentBus,busToday } from '../components/StudentBus';
import { PushPanel } from '../components/PushPanel';
import { clockLabel } from '../components/busData';
import { complaintChip,dateLabel,dayEntries,greetingFor,splitTime } from '../components/homeData';
export function Student({me,signOut}:{me:Me;signOut:()=>void;refreshMe:()=>void}){
 const {data,error,reload}=useLive<any>('/api/student/dashboard'),inbox=useInbox(),cmp=useLive<any>('/api/student/complaints'),bus=useLive<any>('/api/transport/mine'),myBus=busToday(bus.data);
 const [tab,setTab]=useState('home'),[detail,setDetail]=useState<string|null>(null),[msg,setMsg]=useState(''),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[openId,setOpenId]=useState<string|null>(null),[complaintId,setComplaintId]=useState<string|null>(null);
 const unread=(inbox.data?.items??[]).filter((n:any)=>!n.read&&n.visible).length;
 const s=data?.student??me.student, initials=s?.name.split(' ').map((x:string)=>x[0]).slice(0,2).join('')??'ST';
 const daily=data?.daily,r=daily?.student;
 const phase=daily&&+new Date(daily.now)>=+new Date(daily.day+'T12:00:00+05:30')?'evening':'morning';
 const done=phase==='evening'?r?.evening!=='not_verified':r?.morning!=='not_verified';
 const remind=(inbox.data?.items??[]).find((n:any)=>n.kind===`${phase}_reminder`);
 const status=r?.outpass?'Your outpass is active.':r?.onLeave?'Your approved leave is recorded.':phase==='morning'&&r?.morning==='staying_back'?'Staying back is recorded.':phase==='morning'&&r?.morning==='not_required'?'No college departure due.':done?(phase==='evening'?'Your return is verified.':'Your departure is verified.'):(phase==='evening'?'Your return is still pending.':'Verify before you leave.');
 const snooze=async()=>{if(!remind)return;setBusy(true);try{const res=await api('POST',`/api/notifications/${remind.id}/snooze`,{});setMsg(`Reminder snoozed until ${time(res.snoozedUntil)}. Your deadline stays the same.`);await inbox.reload()}catch(e:any){setMsg(e.message)}finally{setBusy(false)}};

 const inProgress=!!r?.outpass,pending=!done&&!inProgress&&!r?.onLeave&&!(phase==='morning'&&(r?.morning==='staying_back'||r?.morning==='not_required'));
 const chip=inProgress?{text:'Active',tone:'grey'}:r?.onLeave?{text:'On leave',tone:'grey'}:phase==='morning'&&r?.morning==='not_required'?{text:'Not required',tone:'grey'}:phase==='morning'&&r?.morning==='staying_back'?{text:'Recorded',tone:'grey'}:done?{text:'Verified',tone:'ok'}:{text:'Pending',tone:''};
 const context=inProgress?'Verify your outpass return at the gate.':r?.onLeave?'No daily verification is due during this approved leave.':phase==='morning'&&r?.morning==='not_required'?'No morning scan is due on this non-college day.':done?(r?.returnAt||r?.departureAt?'Recorded at the hostel gate.':'Evening verification is due by 8:30 PM.'):'Verify at the hostel gate.';
 const deadline=inProgress?{label:'Return by',text:time(r.outpass.dueAt)}:pending?{label:phase==='evening'?'Return by':'Leave by',text:phase==='evening'?'8:30 PM':'8:15 AM'}:done&&(r?.returnAt||r?.departureAt)?{label:'Recorded',text:time(r.returnAt||r.departureAt)}:null;
 const clock=deadline?splitTime(deadline.text):null;
 const entries=dayEntries(inbox.data?.items??[],data?.events??[],actionLabel,3,cmp.data?.complaints??[],inbox.data?.now??data?.now);
 const stamp=(iso:string)=>new Date(iso).toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'})===daily?.day?time(iso):fmt(iso);
 const renderContent=(page:string,openedDetail:string|null)=><>
 {msg&&<p className="status-banner" role="status">{msg}</p>}{error&&<p className="status-banner error-banner">Connection interrupted. Displaying the last loaded data.</p>}
 {!data?<p className="mute">Loading your hostel…</p>:openedDetail==='Profile'?<>
 <div className="profile-identity"><span className="avatar">{initials}</span><h1>{s.name}</h1><p className="small mute">College student</p></div>
 <div className="stats"><div className="stat"><span>Hostel</span><h2>{s.hostel}</h2></div><div className="stat"><span>Room</span><h2>{s.room}</h2></div></div>
 <dl className="facts"><div><dt>Roll number</dt><dd>{s.roll}</dd></div><div><dt>College email</dt><dd>{me.email}</dd></div></dl>
 <details className="panel"><summary>Gate access · {data.gateSetup==='active'?'PIN active':'Setup required'}</summary><p className="small mute">{data.gateSetup==='active'?'Use your demo PIN only at the gate. Ask the guard if you need a replacement.':'Visit the guard with your college ID. The guard will give you a five-minute setup code. Enter it at the gate to activate the PIN delivered to the development mailbox.'}</p></details><PushPanel onMessage={setMsg}/><DevMailbox email={me.email}/><button className="block" onClick={signOut}>Sign out</button>
 </>:openedDetail==='Morning declaration'?<>
 <h1>Staying back today?</h1><p className="mute">Notify security by 8:30 AM. You must still verify at the gate by 8:30 PM. This is separate from paper-approved leave.</p>
 {r?.declaration&&<p className="status-banner">Already reported · {r.declaration.timely?'On time':'Late; departure remains unverified'}</p>}
 <form onSubmit={async e=>{e.preventDefault();setBusy(true);try{const res=await api('POST','/api/student/declaration',{reason});setMsg(res.timely?'Security notified. Verify at the gate this evening.':'Security notified of your late report. Departure remains unverified; verify at the gate this evening.');await reload();await inbox.reload()}catch(e:any){setMsg(e.message)}finally{setBusy(false)}}}>
 <label htmlFor="reason">Reason</label><textarea id="reason" maxLength={500} required value={reason} onChange={e=>setReason(e.target.value)} placeholder="Tell the guard why you're staying back"/><button className="primary block" disabled={busy||!daily.collegeDay}>{busy?'Sending…':'Notify security'}</button></form>
 </>:openedDetail==='Bus'?<StudentBus onMessage={setMsg}/>:openedDetail==='Outpasses'?<StudentOutpasses day={daily.day} email={me.email}/>:openedDetail==='Complaints'?<StudentComplaints key={complaintId??'list'} initialId={complaintId} student={s} onMessage={setMsg}/>:openedDetail?<><h1>{openedDetail}</h1><p className="mute">This module is next in the implementation plan. The approved design is saved; this screen does not submit a request yet.</p></>:page==='home'?<>
 <p className="date-line">{dateLabel(daily.now)}</p>
 <div className="greeting">{greetingFor(daily.now)}, {s.name.split(' ')[0]}.<small>{s.hostel} · Room {s.room}</small></div>
 <section className="verify" aria-label="Verification status"><div className="verify-head"><span>{inProgress?'Outpass':phase==='evening'?'Evening verification':'College departure'}</span><span className={`status-chip ${chip.tone}`}>{chip.text}</span></div>
 <div className="verify-body"><div><h2>{status}</h2><p className="context">{context}</p></div>{deadline&&clock&&<div className="deadline-box"><span className="label">{deadline.label}</span><strong>{clock.clock}</strong>{clock.period&&<span className="period">{clock.period}</span>}</div>}</div>
 {!r?.outpass&&!done&&remind&&+new Date(daily.now)<+new Date(remind.dueAt)&&<div className="verify-foot"><div className="reminder-label">Reminder<strong>{remind.snoozedUntil?`Snoozed until ${time(remind.snoozedUntil)}`:phase==='evening'?'7:45 PM':'7:45 AM'}</strong></div><button className="pill" disabled={busy||!remind.visible||+new Date(daily.now)>=+new Date(remind.dueAt)} onClick={snooze}><Icon name="inbox"/>{!remind.visible?'Reminder snoozed':'Remind me in 10 min'}</button></div>}
 </section>
 <nav className="quick" aria-label="Quick actions">
 <button onClick={()=>setDetail('Bus')}><Icon name="bus"/>Bus</button>
 <button onClick={()=>setDetail('Outpasses')}><Icon name="exit"/>Outpass</button>
 <button onClick={()=>{setComplaintId(null);setDetail('Complaints')}}><Icon name="chat"/>Complaint</button>
 <button onClick={()=>{setDetail('Morning declaration');setReason(r?.declaration?.reason??'')}}><Icon name="calendar"/>Staying back</button>
 <button onClick={()=>setDetail('Profile')}><Icon name="shield"/>Gate PIN</button>
 </nav>
 <PushPanel compact onMessage={setMsg}/>
 {myBus&&<button className="bus-today" onClick={()=>setDetail('Bus')}><Icon name="bus"/><span><strong>Your bus today · {clockLabel(myBus.time,myBus.delay)}</strong><small>{myBus.destination} · {myBus.chip.text}</small></span><Icon name="chevron"/></button>}
 {data.gateSetup!=='active'&&<div className="panel"><h2>Finish gate setup</h2><p className="small mute">Visit the guard with your ID, receive a setup code and enter it at the gate. Your phone is not needed for daily gate actions.</p><button className="text-button" onClick={()=>setDetail('Profile')}>View setup details</button></div>}
 <div className="section-title"><h2>Your day.</h2></div>
 {!entries.length?<Empty title="Nothing yet today" copy="Gate records and messages from your hostel and mess will appear here."/>:<ol className="timeline">{entries.map(e=>{const open=openId===e.id;return <li key={e.id} className={`tl-item ${open?'open':''}`} data-unread={String(e.unread)}><article>
 <button type="button" className="tl-button" aria-expanded={open} aria-controls={`day-${e.id}`} onClick={()=>setOpenId(open?null:e.id)}><span className="tl-meta"><span>{e.source}</span><span>{stamp(e.at)}</span></span><span className="tl-title"><span>{e.title}</span><Icon name="down"/></span>{e.complaint&&(()=>{const c=complaintChip(e.complaint.status);return <span className={`cchip ${c.tone}`} role="status"><i className={c.live?'blink':''}/>{c.label}</span>})()}{!open&&e.summary&&<span className="tl-summary clamp">{e.summary}</span>}</button>
 {open&&<div className="tl-detail" id={`day-${e.id}`}><p>{e.detail||e.summary}</p>{e.fromNotice&&<button className="text-button" onClick={()=>setTab('inbox')}>Open in inbox</button>}{e.complaint&&<button className="text-button" onClick={()=>{setComplaintId(e.complaint!.id);setDetail('Complaints')}}>Open complaint</button>}</div>}</article></li>})}</ol>}
 <button type="button" className="history-link" onClick={()=>setTab('activity')}>View all activity</button>
 </>:page==='activity'?<StudentActivity onOpenComplaint={id=>{setComplaintId(id);setDetail('Complaints')}}/>:page==='services'?<><h1>Services</h1><Row icon="calendar" title="Morning declaration" sub="Not going to college today" onClick={()=>{setDetail('Morning declaration');setReason(r?.declaration?.reason??'')}}/><Row icon="key" title="Gate access" sub={data.gateSetup==='active'?'Demo PIN active':'Finish setup with security'} onClick={()=>setDetail('Profile')}/><Row icon="bus" title="College bus" sub="Reserve, switch or cancel a seat" onClick={()=>setDetail('Bus')}/><Row icon="exit" title="Outpasses" sub="Create a personal-trip pass and view gate records" onClick={()=>setDetail('Outpasses')}/><Row icon="chat" title="Complaints" sub="Report an issue and track progress" onClick={()=>{setComplaintId(null);setDetail('Complaints')}}/><div className="panel"><h2>Today</h2><p className="small mute">College departure 8:15 AM · Staying-back report 8:30 AM · Evening verification 8:30 PM.</p><Badge status={r?.evening??'not_verified'}/></div></>:<Inbox inbox={inbox} onMessage={setMsg} onOpen={n=>{if(n.kind==='complaint'||n.complaintId){setComplaintId(n.complaintId??null);setDetail('Complaints')}else if(n.kind==='morning_reminder'||n.kind==='evening_reminder'||n.kind==='followup'||n.kind==='declaration'){setComplaintId(null);setTab('home');setDetail(null)}}}/>}
 </>;
 return <Shell tab={tab} tabs={['home','activity','services','inbox']} onTab={t=>{setTab(t);setDetail(null);setMsg('')}} profile={initials} onProfile={()=>setDetail('Profile')} detail={detail} onBack={()=>{setDetail(null);setMsg('')}} unread={unread} renderPage={page=>renderContent(page,null)}>
 {detail?renderContent(tab,detail):null}
 </Shell>
}
