import { useEffect, useRef, useState, type ReactNode } from 'react';

const paths:Record<string,ReactNode>={
 home:<><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M9 21v-8h6v8"/></>,
 activity:<><path d="M3 11a9 9 0 1 1 2 7M3 4v7h7"/><path d="M12 7v5l3 2"/></>,
 services:<><rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="3" y="15" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/></>,
 inbox:<><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></>,
 students:<><circle cx="9" cy="7" r="4"/><path d="M2 21v-2a7 7 0 0 1 14 0v2M16 3a4 4 0 0 1 0 8M22 21v-2a7 7 0 0 0-3-6"/></>,
 clock:<><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
 chevron:<path d="m9 5 7 7-7 7"/>,back:<path d="m12 5-7 7 7 7M5 12h15"/>,
 check:<path d="m4 12 5 5L20 6"/>,out:<path d="M5 19 19 5M6 5h13v13"/>,in:<path d="M19 5 5 19M5 6v13h13"/>,
 key:<><circle cx="8" cy="9" r="5"/><path d="m12 13 8 8M16 17l3-3"/></>,
 shield:<><path d="m12 3 8 4v6c0 5-8 8-8 8s-8-3-8-8V7z"/><path d="m8 12 3 3 5-6"/></>,
 meal:<><path d="M4 3v7a3 3 0 0 0 6 0V3M7 3v18M20 3c-5 2-5 10 0 10v8M20 3v10"/></>,
 parcel:<><path d="m3 7 9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7 4l10 6"/></>,
 calendar:<><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 11h18M8 15h2M14 15h2"/></>,
 wifi:<><path d="M2 7a16 16 0 0 1 20 0M5 11a11 11 0 0 1 14 0M8 15a6 6 0 0 1 8 0"/><circle cx="12" cy="19" r="1"/></>,
 settings:<><path d="M3 6h18M3 12h18M3 18h18"/><path d="M7 3v6M16 9v6M9 15v6"/></>,
 sun:<><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1"/></>,
 moon:<path d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11"/>,
 warning:<><path d="m12 3 10 18H2zM12 9v5M12 17v1"/></>,
};
export function Icon({name}:{name:string}){return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]??paths.services}</svg>}
export function Row({icon='chevron',title,sub,onClick,children,notice=false}:{icon?:string;title:string;sub?:string;onClick?:()=>void;children?:ReactNode;notice?:boolean}){
 const content=<><Icon name={icon}/><span className="row-text"><strong>{title}</strong>{sub&&<small>{sub}</small>}{children}</span>{onClick&&<Icon name="chevron"/>}</>;
 return onClick?<button className={`item ${notice?'notice':''}`} onClick={onClick}>{content}</button>:<div className={`item ${notice?'notice':''}`}>{content}</div>;
}
export function Empty({title,copy}:{title:string;copy:string}){return <div className="empty"><Icon name="check"/><h2>{title}</h2><p className="mute">{copy}</p></div>}
export function Badge({status}:{status:string}){const good=['returned','returned_late','verified','verified_late'].includes(status);return <span className={`badge ${good?'green':status==='not_verified'?'red':'grey'}`}>{({returned:'Returned',returned_late:'Returned late',verified:'Verified',verified_late:'Verified late',not_verified:'Return not verified',on_leave:'On leave',staying_back:'Staying back',not_required:'Not required'} as any)[status]??status}</span>}
export function Shell({children,tab,tabs,onTab,profile,onProfile,title='Student',detail,onBack,unread=0}:{children:ReactNode;tab:string;tabs:string[];onTab:(t:string)=>void;profile:string;onProfile:()=>void;title?:string;detail?:string|null;onBack?:()=>void;unread?:number}){
 const [compact,setCompact]=useState(false),[drag,setDrag]=useState<number|null>(null);const main=useRef<HTMLElement>(null),nav=useRef<HTMLElement>(null),gesture=useRef<any>(null),navGesture=useRef<any>(null),blockClick=useRef(false),lastScroll=useRef(0);
 useEffect(()=>{const fit=()=>{const h=Math.min(window.innerHeight,window.visualViewport?.height??Infinity);const w=Math.min(window.innerWidth,window.visualViewport?.width??Infinity);document.documentElement.style.setProperty('--app-h',`${h}px`);document.documentElement.style.setProperty('--app-w',`${w}px`);};fit();window.addEventListener('resize',fit);window.addEventListener('pageshow',fit);window.visualViewport?.addEventListener('resize',fit);return()=>{window.removeEventListener('resize',fit);window.removeEventListener('pageshow',fit);window.visualViewport?.removeEventListener('resize',fit)}},[]);
 useEffect(()=>{main.current?.scrollTo(0,0);lastScroll.current=0;setCompact(false);},[tab,detail]);
 const moveTab=(next:string)=>{if(next!==tab)onTab(next)};
 return <div className="app-shell">
 <header className="brand-header"><span className="brand">hostelmate<span>.</span></span><button className="avatar" onClick={onProfile} aria-label={`Open ${title.toLowerCase()} profile`}>{profile}</button></header>
 <main ref={main} className="main-scroll" onScroll={e=>{const y=e.currentTarget.scrollTop,d=y-lastScroll.current;if(y<24)setCompact(false);else if(Math.abs(d)>5)setCompact(d>0);lastScroll.current=y;}}
 onTouchStart={e=>{if((e.target as HTMLElement).closest('input,textarea,select,button'))return;gesture.current={x:e.touches[0].clientX,y:e.touches[0].clientY};}}
 onTouchEnd={e=>{const g=gesture.current;gesture.current=null;if(!g)return;const dx=e.changedTouches[0].clientX-g.x,dy=e.changedTouches[0].clientY-g.y;if(Math.abs(dx)<70||Math.abs(dy)>Math.abs(dx)*.5)return;if(detail){if(dx>0)onBack?.();return;}const i=tabs.indexOf(tab)+(dx<0?1:-1);if(tabs[i])moveTab(tabs[i]);}}>
 {detail&&<button className="back" onClick={onBack}><Icon name="back"/><span>{detail}</span></button>}
 <div className="page" key={detail??tab}>{children}</div></main>
 {!detail&&<div className="dock-space"><nav ref={nav} className={`dock ${compact?'compact':''}`} aria-label={`${title} navigation`}
 onPointerDown={e=>{if(e.pointerType==='mouse'&&e.button!==0)return;navGesture.current={x:e.clientX,index:tabs.indexOf(tab),id:e.pointerId};blockClick.current=false;}}
 onPointerMove={e=>{const g=navGesture.current;if(!g)return;if(Math.abs(e.clientX-g.x)<8&&!blockClick.current)return;blockClick.current=true;nav.current?.setPointerCapture(e.pointerId);const r=nav.current!.getBoundingClientRect(),cell=(r.width-12)/tabs.length;const raw=(e.clientX-r.left-6)/cell-.5;const delta=raw-g.index;setDrag(Math.max(0,Math.min(tabs.length-1,g.index+(Math.abs(delta)>.35?Math.sign(delta)*Math.max(1,Math.round(Math.abs(delta))):0))));}}
 onPointerUp={e=>{if(blockClick.current&&drag!==null)moveTab(tabs[drag]);if(nav.current?.hasPointerCapture(e.pointerId))nav.current.releasePointerCapture(e.pointerId);navGesture.current=null;setDrag(null);setTimeout(()=>blockClick.current=false,0);}}
 onPointerCancel={()=>{navGesture.current=null;setDrag(null);blockClick.current=false;}}>
 <span className="dock-selection" style={{width:`calc((100% - 12px) / ${tabs.length})`,transform:`translateX(${(drag??tabs.indexOf(tab))*100}%)`}}/>
 {tabs.map(t=><button key={t} className={`dock-button ${tab===t?'on':''}`} aria-current={tab===t?'page':undefined} onClick={()=>{if(!blockClick.current)moveTab(t)}}><Icon name={t}/><span>{t[0].toUpperCase()+t.slice(1)}</span>{t==='inbox'&&unread>0&&<i className="unread-dot"/>}</button>)}
 </nav></div>}
 </div>
}
