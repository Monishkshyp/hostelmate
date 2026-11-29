import { api, fmt, useLive } from '../api';
import { Empty, Row } from './Shell';
export function useInbox(){return useLive<any>('/api/notifications')}
export function Inbox({inbox,onMessage,onOpen}:{inbox:ReturnType<typeof useInbox>;onMessage:(s:string)=>void;onOpen?:(n:any)=>void}){
 const open=(n:any)=>{if(!n.read)void api('POST',`/api/notifications/${n.id}/read`,{}).then(()=>inbox.reload()).catch(()=>{});onOpen?.(n)};
 const items=inbox.data?.items??[];
 return <><h1>Inbox</h1>{inbox.error&&<p className="status-banner error-banner">Connection interrupted. Showing the last loaded inbox.</p>}
 {!items.length&&<Empty title="You're up to date" copy="Reminders, hostel updates and parcel notices will appear here."/>}
 {items.map((n:any)=><div key={n.id} className="panel"><Row notice icon={n.kind==='mess'?'meal':n.kind==='parcel'?'parcel':'inbox'} title={n.title} sub={`${fmt(n.createdAt)}${n.read?' · Read':''}`} onClick={onOpen?()=>open(n):undefined}/><p className="small mute" style={onOpen?{cursor:'pointer'}:undefined} onClick={onOpen?()=>open(n):undefined}>{n.body}</p>
 {n.snoozedUntil&&<p className="small mute">Snoozed until {fmt(n.snoozedUntil)}</p>}
 <div className="row" style={{marginTop:12}}>{!n.read&&<button onClick={()=>api('POST',`/api/notifications/${n.id}/read`,{}).then(()=>inbox.reload()).catch(e=>onMessage(e.message))}>Mark read</button>}
 {n.dueAt&&+new Date(n.dueAt)>+new Date(inbox.data.now)&&n.visible&&<button onClick={()=>api('POST',`/api/notifications/${n.id}/snooze`,{}).then(r=>{onMessage(`Reminder snoozed until ${fmt(r.snoozedUntil)}. The deadline is unchanged.`);inbox.reload()}).catch(e=>onMessage(e.message))}>Snooze 10 min</button>}</div></div>)}
 </>
}
