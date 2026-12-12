import { useEffect, useState } from 'react';
import { Icon } from './Shell';
import { disablePush, enablePush, pushState, sendTestPush, type PushState } from '../push';

const COPY:Record<PushState,{title:string;sub:string}>={
 on:{title:'Phone notifications are on',sub:'Alerts arrive even when the app is closed.'},
 off:{title:'Get alerts on this phone',sub:'Bus updates, gate reminders and complaint replies, even when the app is closed.'},
 denied:{title:'Notifications are blocked',sub:'Allow notifications for this site in your browser settings, then come back here.'},
 'install-first':{title:'Add Hostel Mate to your Home Screen',sub:'On iPhone, tap Share, then “Add to Home Screen”, and open the app from there to turn on alerts (iOS 16.4 or later).'},
 unsupported:{title:'Notifications aren’t available here',sub:'This browser can’t receive alerts. You will still see every notice in the app.'},
};

const WHAT={student:'Bus updates, gate reminders and complaint replies, even when the app is closed.',security:'Students not back on time, follow-ups and new complaints, even when the app is closed.',mess:'Mess notices for your hostel, even when the app is closed.'};

export function PushPanel({compact=false,role='student',onMessage}:{compact?:boolean;role?:keyof typeof WHAT;onMessage:(m:string)=>void}){
 const [state,setState]=useState<PushState|null>(null),[busy,setBusy]=useState(false),[hidden,setHidden]=useState(()=>{try{return compact&&localStorage.getItem('hm-push-nudge')==='hide'}catch{return false}});
 useEffect(()=>{void pushState().then(setState).catch(()=>setState('unsupported'))},[]);
 if(!state||hidden)return null;
 if(compact&&state!=='off')return null;
 const run=async(fn:()=>Promise<unknown>,ok:string)=>{if(busy)return;setBusy(true);onMessage('');try{await fn();onMessage(ok)}catch(e:any){onMessage(e.message)}finally{setBusy(false);setState(await pushState().catch(()=>'unsupported' as const))}};
 const c=state==='off'?{...COPY.off,sub:WHAT[role]}:COPY[state];
 return <section className={`push-card ${state}${compact?' compact':''}`} aria-live="polite">
  <span className="push-icon"><Icon name="inbox"/></span>
  <div className="push-text"><strong>{c.title}</strong><small>{c.sub}</small>
   <div className="push-actions">
    {state==='off'&&<button className="primary" disabled={busy} onClick={()=>void run(enablePush,'Phone notifications are on.')}>{busy?'Turning on…':'Turn on'}</button>}
    {state==='on'&&<><button disabled={busy} onClick={()=>void run(sendTestPush,'Test sent. It should arrive in a few seconds.')}>Send a test</button><button className="link" disabled={busy} onClick={()=>void run(disablePush,'Phone notifications are off.')}>Turn off</button></>}
    {compact&&<button className="link" onClick={()=>{setHidden(true);try{localStorage.setItem('hm-push-nudge','hide')}catch{}}}>Not now</button>}
   </div>
  </div>
 </section>;
}
