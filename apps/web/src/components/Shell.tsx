import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react';
import { boundedPosition, captureLossCancels, dockCompactState, dockTarget, pageTarget, dragVelocity, settleDuration, pageMotion, releaseTarget } from './gesture';
import { viewportLayout } from '../viewport';
import { currentTheme, setTheme, type Theme } from '../theme';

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
 down:<path d="m6 9 6 6 6-6"/>,chat:<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>,exit:<><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/></>,
 bus:<><rect x="4" y="3" width="16" height="14" rx="3"/><path d="M4 11h16M8 21v-4M16 21v-4M8 14h.01M16 14h.01"/></>,
 warning:<><path d="m12 3 10 18H2zM12 9v5M12 17v1"/></>,
};
export function Icon({name}:{name:string}){return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]??paths.services}</svg>}
export function ThemeToggle(){
 const [theme,setT]=useState<Theme>(currentTheme());
 useEffect(()=>{const sync=()=>setT(currentTheme());window.addEventListener('hostelmate:theme',sync);return()=>window.removeEventListener('hostelmate:theme',sync)},[]);
 const next=theme==='dark'?'light':'dark';
 return <button type="button" className="icon-button" aria-label={`Switch to ${next} appearance`} title={`Switch to ${next} appearance`} onClick={()=>setTheme(next)}><Icon name={theme==='dark'?'sun':'moon'}/></button>;
}
export function Row({icon='chevron',title,sub,onClick,children,notice=false}:{icon?:string;title:string;sub?:string;onClick?:()=>void;children?:ReactNode;notice?:boolean}){
 const content=<><Icon name={icon}/><span className="row-text"><strong>{title}</strong>{sub&&<small>{sub}</small>}{children}</span>{onClick&&<Icon name="chevron"/>}</>;
 return onClick?<button className={`item ${notice?'notice':''}`} onClick={onClick}>{content}</button>:<div className={`item ${notice?'notice':''}`}>{content}</div>;
}
export function Empty({title,copy}:{title:string;copy:string}){return <div className="empty"><Icon name="check"/><h2>{title}</h2><p className="mute">{copy}</p></div>}
export function Badge({status}:{status:string}){const good=['returned','returned_late','verified','verified_late'].includes(status);return <span className={`badge ${good?'green':status==='not_verified'?'red':'grey'}`}>{({returned:'Returned',returned_late:'Returned late',verified:'Verified',verified_late:'Verified late',not_verified:'Return not verified',on_leave:'On leave',staying_back:'Staying back',not_required:'Not required',outpass:'Outpass'} as any)[status]??status}</span>}
type Gesture={id:number;kind:'pages'|'detail'|'dock';x:number;y:number;lastX:number;lastAt:number;velocity:number;axis:'pending'|'x'|'y';base:number;anchor:number;width:number;position:number;interrupted:boolean;resume:number|null};
type ShellProps={children?:ReactNode;renderPage:(page:string)=>ReactNode;tab:string;tabs:string[];onTab:(t:string)=>void;profile:string;onProfile:()=>void;title?:string;detail?:string|null;onBack?:()=>void;unread?:number};

export function Shell({children,renderPage,tab,tabs,onTab,profile,onProfile,title='Student',detail,onBack,unread=0}:ShellProps){
 const [compact,setCompact]=useState(false);
 const body=useRef<HTMLDivElement>(null),viewport=useRef<HTMLDivElement>(null),track=useRef<HTMLDivElement>(null),layer=useRef<HTMLDivElement>(null),nav=useRef<HTMLElement>(null);
 const gesture=useRef<Gesture|null>(null),suppressClick=useRef(false),scrolls=useRef(new Map<string,number>()),anchors=useRef(new Map<string,number>());
 const frame=useRef<number>(0),finishTimer=useRef<number>(0),pendingFinish=useRef<(()=>void)|null>(null),settlingElement=useRef<HTMLElement|null>(null),previousDetail=useRef<string|null>(null),painted=useRef(0);
 const completedTab=useRef<string|null>(null);
 // The page an unfinished slide is heading to. Survives an interrupting touch so a tap or a scroll resumes it instead of undoing it.
 const heading=useRef<number|null>(null);
 const current=useRef({tab,tabs,detail,onTab,onBack});current.current={tab,tabs,detail,onTab,onBack};
 const index=Math.max(0,tabs.indexOf(tab));
 const width=()=>viewport.current?.clientWidth??body.current?.clientWidth??1;
 const reduced=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches;
 const readX=(el:HTMLElement|null)=>{
  if(!el)return 0;const transform=getComputedStyle(el).transform;
  return transform==='none'?0:new DOMMatrixReadOnly(transform).m41;
 };
 const cancelFinish=()=>{cancelAnimationFrame(frame.current);frame.current=0;clearTimeout(finishTimer.current);pendingFinish.current=null;settlingElement.current=null;};
 const finish=()=>{cancelAnimationFrame(frame.current);frame.current=0;const done=pendingFinish.current;cancelFinish();body.current?.removeAttribute('data-settling');done?.();};
 const selection=(fraction:number,animate=false)=>{
  const selected=nav.current?.querySelector<HTMLElement>('.dock-selection');if(!selected)return;
  // The highlighted label follows the pill during motion instead of waiting for the page to come to rest.
  const near=Math.round(fraction);nav.current!.querySelectorAll<HTMLElement>('.dock-button').forEach((b,i)=>b.classList.toggle('on',i===near));
  selected.style.transition=animate&&!reduced()?'transform 180ms cubic-bezier(.2,.75,.25,1)':'none';
  selected.style.transform=`translateX(${fraction*100}%)`;
 };
 const paint=(x:number,w=width())=>{
  painted.current=x;if(track.current)track.current.style.transform=`translate3d(${x}px,0,0)`;
  selection(Math.max(0,Math.min(tabs.length-1,-x/w)));
 };
 const freeze=(el:HTMLElement|null)=>{
  const x=readX(el);if(el){el.style.transition='none';el.style.transform=`translate3d(${x}px,0,0)`;}return x;
 };
 const settle=(el:HTMLElement|null,x:number,done?:()=>void,velocity=0,since?:number)=>{
  cancelAnimationFrame(frame.current);frame.current=0;cancelFinish();
  if(!el){done?.();return;}
  const start=freeze(el);
  if(reduced()||Math.abs(start-x)<.5){el.style.transform=`translate3d(${x}px,0,0)`;done?.();return;}
  body.current?.setAttribute('data-settling','true');
  if(el===track.current){
   // Time runs from the last finger sample, so the first frame after release already moves at the finger's speed.
   const began=Math.min(performance.now(),since??Infinity),w=width(),motion=pageMotion(start,x,velocity);
   pendingFinish.current=done??(()=>{});settlingElement.current=el;
   // One trajectory drives both pages and the dock. React commits the active page only at rest.
   const tick=(now:number)=>{
    const state=motion(now-began);
    if(state.done){paint(x,w);finish();return;}
    paint(state.position,w);frame.current=requestAnimationFrame(tick);
   };
   frame.current=requestAnimationFrame(tick);
   return;
  }
  // Start from the actual interrupted position, including a drag reversed during an earlier transition.
  void el.offsetWidth;
  const duration=settleDuration(x-start,width());
  el.style.transition=`transform ${duration}ms cubic-bezier(.2,.75,.25,1)`;
  el.style.transform=`translate3d(${x}px,0,0)`;
  pendingFinish.current=done??(()=>{});settlingElement.current=el;finishTimer.current=window.setTimeout(finish,duration+60);
 };
 // A tap on the dock (or the inbox bell) goes straight to that page, like a native tab bar: sliding the track there
 // would sweep through every page in between. Only the dock pill moves.
 const jumpTo=(next:number)=>{
  if(next<0||next>=tabs.length)return;
  heading.current=null;cancelAnimationFrame(frame.current);frame.current=0;cancelFinish();body.current?.removeAttribute('data-settling');
  const x=-next*width();painted.current=x;
  if(track.current){track.current.style.transition='none';track.current.style.transform=`translate3d(${x}px,0,0)`;}
  selection(next,true);
  const name=tabs[next];
  if(current.current.tab!==name){completedTab.current=name;current.current.onTab(name);}
 };
 const chooseTab=(next:number,velocity=0,since?:number)=>{
  if(next<0||next>=tabs.length)return;
  const name=tabs[next];heading.current=next;
  settle(track.current,-next*width(),()=>{
   heading.current=null;
   if(current.current.tab!==name){completedTab.current=name;current.current.onTab(name);}
  },velocity,since);
 };
 const closeDetail=()=>settle(layer.current,width(),()=>current.current.onBack?.());

 // CSS owns the normal drawable viewport. VisualViewport offsets apply only to an open keyboard.
 useEffect(()=>{
  let fitFrame=0;let rotationTimers:number[]=[];
  const fit=()=>{
   const editing=!!document.activeElement?.matches('input,textarea,select,[contenteditable="true"]');
   const v=window.visualViewport;
   const layout=viewportLayout(innerHeight,v?.height??innerHeight,v?.offsetTop??0,v?.scale??1,editing);
   const style=document.documentElement.style;
   for(const [name,value] of Object.entries({'--app-h':layout.height,'--app-top':layout.top,'--app-w':'100%'})){
    if(style.getPropertyValue(name)!==value)style.setProperty(name,value);
   }
  };
  const schedule=()=>{if(!fitFrame)fitFrame=requestAnimationFrame(()=>{fitFrame=0;fit();});};
  // iOS reports intermediate dimensions while rotating. Re-read after its viewport/safe-area updates settle.
  const rotate=()=>{
   rotationTimers.forEach(clearTimeout);
   schedule();rotationTimers=[100,300,600].map(delay=>window.setTimeout(schedule,delay));
  };
  fit();window.addEventListener('resize',schedule);window.addEventListener('pageshow',rotate);
  window.addEventListener('orientationchange',rotate);screen.orientation?.addEventListener('change',rotate);
  document.addEventListener('focusin',schedule);document.addEventListener('focusout',schedule);
  visualViewport?.addEventListener('resize',schedule);visualViewport?.addEventListener('scroll',schedule);
  return()=>{
   cancelAnimationFrame(fitFrame);rotationTimers.forEach(clearTimeout);
   window.removeEventListener('resize',schedule);window.removeEventListener('pageshow',rotate);
   window.removeEventListener('orientationchange',rotate);screen.orientation?.removeEventListener('change',rotate);
   document.removeEventListener('focusin',schedule);document.removeEventListener('focusout',schedule);
   visualViewport?.removeEventListener('resize',schedule);visualViewport?.removeEventListener('scroll',schedule);
  };
 },[]);
 useLayoutEffect(()=>{
  setCompact(false);
  if(completedTab.current===tab){completedTab.current=null;paint(-index*width());}
  else{completedTab.current=null;jumpTo(index);}
  const focused=document.activeElement as HTMLElement|null;
  if(focused?.closest('.pager-panel[inert]'))focused.blur();
 },[tab]);
 useLayoutEffect(()=>{
  if(detail&&!previousDetail.current&&layer.current){
   const el=layer.current;el.style.transition='none';el.style.transform=`translate3d(${width()}px,0,0)`;
   settle(el,0);
  }
  previousDetail.current=detail??null;
 },[detail]);
 useEffect(()=>{
  let lastWidth=width();
  const observer=new ResizeObserver(()=>{
   const w=width();if(Math.abs(w-lastWidth)<1)return;lastWidth=w;
   const headed=heading.current;heading.current=null;
   gesture.current=null;cancelAnimationFrame(frame.current);frame.current=0;cancelFinish();body.current?.removeAttribute('data-dragging');body.current?.removeAttribute('data-settling');setCompact(false);
   const {tabs:names,tab:active,onTab:select}=current.current;
   if(track.current)track.current.style.transition='none';
   // A rotation during a slide finishes it at its destination rather than undoing it.
   if(headed!==null&&names[headed]&&names[headed]!==active){paint(-headed*w);completedTab.current=names[headed];select(names[headed]);}
   else paint(-Math.max(0,names.indexOf(active))*w);
   if(layer.current){layer.current.style.transition='none';layer.current.style.transform='translate3d(0,0,0)';}
  });
  if(viewport.current)observer.observe(viewport.current);
  return()=>{observer.disconnect();cancelAnimationFrame(frame.current);frame.current=0;cancelFinish()};
 },[]);

 const start=(e:ReactPointerEvent<HTMLElement>,kind:Gesture['kind'])=>{
  suppressClick.current=false;
  if(!e.isPrimary||(e.pointerType==='mouse'&&e.button!==0)||gesture.current)return;
  const target=e.target as HTMLElement;
  // Buttons/cards participate. Only editing controls and deliberate inner horizontal controls opt out.
  if(target.closest('input,textarea,select,[contenteditable="true"],[data-no-page-swipe]'))return;
  if(kind!=='dock'&&target.closest('.dock'))return;
  if(kind==='dock'&&compact)return;
  const selectedText=window.getSelection();
  if(selectedText&&!selectedText.isCollapsed&&selectedText.containsNode(target,true))return;
  const w=width(),interrupted=kind!=='detail'&&!!pendingFinish.current&&settlingElement.current===track.current;
  const resume=interrupted?heading.current:null;
  const base=interrupted?freeze(track.current):readX(kind==='detail'?layer.current:track.current);
  if(interrupted){cancelFinish();body.current?.removeAttribute('data-settling');selection(-base/w);}
  gesture.current={id:e.pointerId,kind,x:e.clientX,y:e.clientY,lastX:e.clientX,lastAt:performance.now(),velocity:0,axis:'pending',base,anchor:Math.max(0,Math.min(tabs.length-1,Math.round(-base/w))),width:w,position:base,interrupted,resume};
 };
 const move=(e:ReactPointerEvent<HTMLElement>)=>{
  const g=gesture.current;if(!g||g.id!==e.pointerId)return;
  const dx=e.clientX-g.x,dy=e.clientY-g.y;
  if(g.axis==='pending'){
   if(Math.max(Math.abs(dx),Math.abs(dy))<5)return;
   if(Math.abs(dy)>Math.abs(dx)*1.05){g.axis='y';if(g.interrupted){g.interrupted=false;resumeSlide(g);}return;}
   if(Math.abs(dx)<=Math.abs(dy)*1.05)return;
   g.axis='x';cancelFinish();g.base=freeze(g.kind==='detail'?layer.current:track.current);
   g.anchor=Math.max(0,Math.min(tabs.length-1,Math.round(-g.base/g.width)));
   body.current?.setAttribute('data-dragging','true');suppressClick.current=true;
   e.currentTarget.setPointerCapture(e.pointerId);
  }
  if(g.axis!=='x')return;
  e.preventDefault();const now=performance.now(),dt=now-g.lastAt;
  g.velocity=dragVelocity(g.velocity,e.clientX-g.lastX,dt);
  g.lastX=e.clientX;g.lastAt=now;
  if(g.kind==='detail')g.position=Math.max(0,Math.min(g.width,g.base+dx));
  else if(g.kind==='dock'){
   const rect=nav.current!.getBoundingClientRect(),cell=(rect.width-12)/tabs.length;
   const fraction=Math.max(0,Math.min(tabs.length-1,(e.clientX-rect.left-6)/cell-.5));g.position=-fraction*g.width;
  }else g.position=boundedPosition(g.base+dx,g.width,tabs.length);
  if(frame.current)return;
  frame.current=requestAnimationFrame(()=>{
   frame.current=0;
   if(gesture.current!==g)return;
   if(g.kind==='detail'){if(layer.current)layer.current.style.transform=`translate3d(${g.position}px,0,0)`;}
   else paint(g.position,g.width);
  });
 };
 const end=(e:ReactPointerEvent<HTMLElement>,cancelled=false)=>{
  const g=gesture.current;if(!g||g.id!==e.pointerId)return;
  // Only a horizontal drag owns the animation frame; otherwise it may belong to a slide that this touch resumed.
  gesture.current=null;if(g.axis==='x'){cancelAnimationFrame(frame.current);frame.current=0;}body.current?.removeAttribute('data-dragging');
  if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
  if(g.axis!=='x'){if(g.interrupted)resumeSlide(g);return;}
  const velocity=performance.now()-g.lastAt>90?0:g.velocity;
  if(g.kind==='detail'){
   if(layer.current)layer.current.style.transform=`translate3d(${g.position}px,0,0)`;
   const complete=!cancelled&&pageTarget(1,g.position,g.width,velocity,2)===0;
   if(complete)closeDetail();else settle(layer.current,0);
  }else{
   paint(g.position);
   let target=cancelled?(g.resume??Math.max(0,tabs.indexOf(current.current.tab))):g.kind==='dock'?dockTarget(g.anchor,-g.position/g.width,tabs.length):releaseTarget(g.position,g.width,velocity,g.position-g.base,tabs.length);
   // A second flick in the same direction while a slide is still running adds one more page.
   if(!cancelled&&g.kind==='pages'&&g.resume!==null&&target===g.resume&&Math.abs(velocity)>=.35&&Math.sign(-velocity)===Math.sign(g.resume+g.position/g.width))target=Math.max(0,Math.min(tabs.length-1,g.resume+Math.sign(-velocity)));
   chooseTab(target,cancelled||g.kind==='dock'?0:velocity,velocity?g.lastAt:undefined);
  }
 };
 // A touch that stopped a slide but did not become a horizontal drag (a tap, a vertical scroll) lets the slide carry on.
 const resumeSlide=(g:Gesture)=>chooseTab(g.resume??Math.max(0,Math.min(tabs.length-1,Math.round(-readX(track.current)/g.width))));
 const captureLost=(e:ReactPointerEvent<HTMLElement>)=>{
  // Ignore a child's implicit touch capture being transferred to this owner.
  if(captureLossCancels(e.target,e.currentTarget,e.pointerId,gesture.current?.id,e.currentTarget.hasPointerCapture(e.pointerId)))end(e,true);
 };
 const scroll=(name:string,el:HTMLElement)=>{
  const next=dockCompactState(compact,el.scrollTop,scrolls.current.get(name)??0,anchors.current.get(name)??0,el.scrollHeight-el.clientHeight);
  scrolls.current.set(name,next.y);anchors.current.set(name,next.anchor);
  if(name!==tab||detail||gesture.current?.axis==='x')return;
  if(next.compact!==compact)setCompact(next.compact);
 };

 return <div className="app-shell">
  <header className="brand-header"><span className="brand">hostelmate<span>.</span></span><div className="top-actions">{tabs.includes('inbox')&&<button type="button" className="icon-button" onClick={()=>onTab('inbox')} aria-label={unread>0?`Inbox, ${unread} unread`:'Inbox, no unread'}><Icon name="inbox"/>{unread>0&&<i className="bell-badge" aria-hidden="true">{unread>9?'9+':unread}</i>}</button>}<ThemeToggle/><button className="avatar" onClick={onProfile} aria-label={`Open ${title.toLowerCase()} profile`}>{profile}</button></div></header>
  <div className="shell-body" ref={body}
   onPointerDown={e=>start(e,detail?'detail':'pages')} onPointerMove={move} onPointerUp={e=>end(e)} onPointerCancel={e=>end(e,true)} onLostPointerCapture={captureLost}
   onKeyDownCapture={()=>{suppressClick.current=false;}} onClickCapture={e=>{if(suppressClick.current){e.preventDefault();e.stopPropagation();suppressClick.current=false;}}}>
   <div className="pager-viewport" ref={viewport} aria-label={`${title} pages`}>
    <div className="pager-track" ref={track} onTransitionEnd={e=>{if(e.target===track.current&&settlingElement.current===track.current&&e.propertyName==='transform')finish();}}>
     {tabs.map(name=><section key={name} className="pager-panel main-scroll" data-page={name} aria-label={name[0].toUpperCase()+name.slice(1)} aria-hidden={name!==tab||!!detail} inert={name!==tab||!!detail} onScroll={e=>scroll(name,e.currentTarget)}><div className="page">{renderPage(name)}</div></section>)}
    </div>
   </div>
   <div className="dock-space" aria-hidden={!!detail} inert={!!detail}>
    <nav ref={nav} className={`dock ${compact?'compact':''}`} aria-label={`${title} navigation`}
     onPointerDown={e=>{e.stopPropagation();start(e,'dock')}} onPointerMove={e=>{e.stopPropagation();move(e)}} onPointerUp={e=>{e.stopPropagation();end(e)}} onPointerCancel={e=>{e.stopPropagation();end(e,true)}} onLostPointerCapture={e=>{e.stopPropagation();captureLost(e)}}>
     <span className="dock-selection" aria-hidden="true" style={{width:`calc((100% - 12px) / ${tabs.length})`}}/>
     {tabs.map((name,i)=><button key={name} aria-label={compact?`${name[0].toUpperCase()+name.slice(1)}, show all tabs`:name[0].toUpperCase()+name.slice(1)} className={`dock-button ${tab===name?'on':''}`} aria-current={tab===name?'page':undefined} onClick={()=>compact?setCompact(false):jumpTo(i)}><Icon name={name}/><span>{name[0].toUpperCase()+name.slice(1)}</span></button>)}
    </nav>
   </div>
   {detail&&<div ref={layer} className="detail-layer" onTransitionEnd={e=>{if(e.target===layer.current&&settlingElement.current===layer.current&&e.propertyName==='transform')finish();}}><main className="main-scroll detail-scroll" aria-label={detail}><button className="back" onClick={closeDetail}><Icon name="back"/><span>{detail}</span></button><div className="page">{children}</div></main></div>}
  </div>
 </div>
}
