import { useEffect, useState } from 'react';
import { api, ApiError } from './api';
import { Auth } from './pages/Auth';
import { Student } from './pages/Student';
import { Security } from './pages/Security';
import { Admin } from './pages/Admin';
import { Gate } from './pages/Gate';
import { Mess } from './pages/Mess';

export interface Me { email: string; role: 'student' | 'security' | 'mess' | 'admin'; hostelId: string | null; registrationStage: string; student: any; duty: any }

export function App() {
  // The gate is a separate, public-facing screen. It has no staff navigation and no role switcher.
  if (location.pathname.startsWith('/gate')) return <Gate />;
  return <Authed />;
}

function Authed() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [failure,setFailure]=useState('');
  const refresh = () => api<Me>('GET', '/api/me').then(d=>{setMe(d);setFailure('')}).catch(e => { if (e instanceof ApiError && e.status === 401) setMe(null); else setFailure('Cannot connect to the server. Your session has not been signed out.'); });
  useEffect(() => { refresh(); }, []);
  if (me === undefined) return <div className="auth-app"><span className="brand">hostelmate.</span><p className="status-banner">{failure||'Connecting…'}</p>{failure&&<button onClick={refresh}>Retry connection</button>}</div>;
  if (me === null) return <Auth onDone={refresh} />;
  const signOut = async () => { await api('POST', '/api/auth/logout', {}); setMe(null); };
  if (me.registrationStage === 'password_needed') return <Auth onDone={refresh} resumeEmail={me.email} />;
  // The backend decides what each account may call; this only chooses which screen to draw.
  switch (me.role) {
    case 'student': return <Student me={me} signOut={signOut} refreshMe={refresh} />;
    case 'security': return <Security me={me} signOut={signOut} />;
    case 'admin': return <Admin me={me} signOut={signOut} />;
    case 'mess': return <Mess me={me} signOut={signOut} />;
  }
}
