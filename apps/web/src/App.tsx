import { useEffect, useRef, useState } from 'react';
import { api, ApiError,settleMutations } from './api';
import {activityReporter} from './sessionActivity';
import { Auth } from './pages/Auth';
import { Student } from './pages/Student';
import { Security } from './pages/Security';
import { Admin } from './pages/Admin';
import {AdminMfa} from './pages/AdminMfa';
import { Gate } from './pages/Gate';
import { Mess } from './pages/Mess';
import { Transport } from './pages/Transport';
import { forgetPush, relinkPush } from './push';

export interface Me { email: string; role: 'student' | 'security' | 'mess' | 'admin' | 'transport'; hostelId: string | null; registrationStage: string; student: any; duty: any; mfa?:{enabled:boolean;verified:boolean};session?:{expiresAt:string;fresh:boolean;passwordFresh?:boolean;emailFresh?:boolean;mfaFresh?:boolean} }

export function App() {
  // The gate is a separate, public-facing screen. It has no staff navigation and no role switcher.
  if (location.pathname.startsWith('/gate')) return <Gate />;
  return <Authed />;
}

function Authed() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [failure,setFailure]=useState('');
  const authVersion=useRef(0);
  const refresh = () => {const version=++authVersion.current;return api<Me>('GET', '/api/me').then(d=>{if(version===authVersion.current){setMe(d);setFailure('');}}).catch(e => {if(version!==authVersion.current)return; if (e instanceof ApiError && e.status === 401) setMe(null); else setFailure('Cannot connect to the server. Your session has not been signed out.'); });};
  useEffect(() => {
    void refresh();let queued=false,active=true;
    const recheck=()=>{if(queued)return;queued=true;void settleMutations().then(()=>{if(active)return refresh();}).finally(()=>{queued=false;});};
    window.addEventListener('hostelmate:auth-changed',recheck);
    return()=>{active=false;window.removeEventListener('hostelmate:auth-changed',recheck);};
  }, []);
  useEffect(()=>{
    if(!me)return;
    const report=activityReporter(()=>api('POST','/api/auth/activity',{}),()=>performance.now(),()=>document.visibilityState==='visible');
    const events=['pointerdown','keydown','wheel','touchstart'] as const;
    events.forEach(name=>document.addEventListener(name,report,{passive:true,capture:true}));
    return()=>events.forEach(name=>document.removeEventListener(name,report,{capture:true}));
  },[me?.email]);
  // Re-link this phone's notification opt-in to the current sign-in (hooks must run before any early return).
  const ready=!!me&&!['password_needed','mfa_setup','mfa_verify'].includes(me.registrationStage);
  useEffect(()=>{if(ready)void relinkPush();},[ready,me?.email]);
  if (me === undefined) return <div className="auth-app"><span className="brand">hostelmate.</span><p className="status-banner">{failure||'Connecting…'}</p>{failure&&<button onClick={refresh}>Retry connection</button>}</div>;
  if (me === null) return <Auth onDone={refresh} />;
  const signOut = async () => { await forgetPush(); await api('POST', '/api/auth/logout', {}); authVersion.current++;setMe(null); };
  if (me.registrationStage === 'password_needed') return <Auth onDone={refresh} resumeEmail={me.email} />;
  if(me.registrationStage==='mfa_setup'||me.registrationStage==='mfa_verify')return <AdminMfa me={me} onRefresh={refresh} onDone={refresh} signOut={signOut}/>;
  // The backend decides what each account may call; this only chooses which screen to draw.
  switch (me.role) {
    case 'student': return <Student me={me} signOut={signOut} refreshMe={refresh} />;
    case 'security': return <Security me={me} signOut={signOut} />;
    case 'admin': return <Admin me={me} signOut={signOut} refreshMe={refresh} />;
    case 'mess': return <Mess me={me} signOut={signOut} />;
    case 'transport': return <Transport me={me} signOut={signOut} />;
  }
}
