import { useState } from 'react';
import { api, useLive } from '../api';
import { Empty, Icon } from './Shell';
import { dayLabel, istDayOf, noticeCategory } from './homeData';
export function useInbox(){return useLive<any>('/api/notifications')}
const clock=(iso:string)=>new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',hour:'numeric',minute:'2-digit',hour12:true}).format(new Date(iso));
export function Inbox({inbox,onMessage,onOpen}:{inbox:ReturnType<typeof useInbox>;onMessage:(s:string)=>void;onOpen?:(n:any)=>void}){
 const [filter,setFilter]=useState('All');
 const open=(n:any)=>{if(!n.read)void api('POST',`/api/notifications/${n.id}/read`,{}).then(()=>inbox.reload()).catch(e=>onMessage(e.message));onOpen?.(n)};
 const items:any[]=inbox.data?.items??[],now:string=inbox.data?.now??new Date().toISOString(),today=istDayOf(now);
 const unread=items.filter(n=>!n.read).length;
 const cats=[...new Set(items.map(n=>noticeCategory(String(n.kind??'')).label))];
 const shown=items.filter(n=>filter==='All'||(filter==='Unread'?!n.read:noticeCategory(String(n.kind??'')).label===filter));
 const days=[...new Set(shown.map(n=>istDayOf(n.createdAt)))];
 return <>
  <h1>Inbox</h1>
  {inbox.error&&<p className="status-banner error-banner">Connection interrupted. Showing the last loaded inbox.</p>}
  {!items.length&&<Empty title="You're up to date" copy="Reminders, hostel updates and parcel notices will appear here."/>}
  {items.length>0&&<div className="filters inbox-filters" role="group" aria-label="Filter notifications">
   {['All',...(unread?['Unread']:[]),...cats].map(f=><button key={f} className={filter===f?'selected':''} aria-pressed={filter===f} onClick={()=>setFilter(f)}>{f}{f==='Unread'?` · ${unread}`:''}</button>)}
  </div>}
  {items.length>0&&!shown.length&&<Empty title="Nothing here" copy="No notifications match this filter."/>}
  {days.map(day=><section key={day} className="note-day">
   <h2 className="note-day-title">{dayLabel(day,today)}</h2>
   {shown.filter(n=>istDayOf(n.createdAt)===day).map(n=>{const c=noticeCategory(String(n.kind??''));
    return <article key={n.id} className={`note tone-${c.tone} ${n.read?'is-read':'is-unread'}`}>
     <button className="note-main" onClick={()=>open(n)} aria-label={`${c.label}: ${n.title}${n.read?'':', unread'}`}>
      <span className="note-ico" aria-hidden="true"><Icon name={c.icon}/></span>
      <span className="note-text">
       <span className="note-top"><span className="note-cat">{c.label}</span><span className="note-time">{clock(n.createdAt)}{n.read?'':<i className="note-dot" aria-hidden="true"/>}</span></span>
       <strong className="note-title">{n.title}</strong>
       {n.body&&<span className="note-body">{n.body}</span>}
       {n.snoozedUntil&&<span className="note-body">Snoozed until {clock(n.snoozedUntil)}</span>}
      </span>
      {onOpen&&<Icon name="chevron"/>}
     </button>
     {(!n.read||(n.dueAt&&+new Date(n.dueAt)>+new Date(now)&&n.visible))&&<div className="note-actions">
      {!n.read&&<button className="text-button" onClick={()=>api('POST',`/api/notifications/${n.id}/read`,{}).then(()=>inbox.reload()).catch(e=>onMessage(e.message))}>Mark read</button>}
      {n.dueAt&&+new Date(n.dueAt)>+new Date(now)&&n.visible&&<button className="text-button" onClick={()=>api('POST',`/api/notifications/${n.id}/snooze`,{}).then(r=>{onMessage(`Reminder snoozed. The deadline is unchanged.`);inbox.reload()}).catch(e=>onMessage(e.message))}>Snooze 10 min</button>}
     </div>}
    </article>})}
  </section>)}
 </>
}
