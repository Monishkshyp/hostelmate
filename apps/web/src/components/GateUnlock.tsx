import React,{useState} from 'react';
import {unlockGate} from './gateUnlockAction';

type Gate={id:string;name:string};
export function GateUnlock({gates,onDuty,onUnlocked}:{gates:Gate[];onDuty:boolean;onUnlocked:()=>void|Promise<void>}){
 const [gate,setGate]=useState(gates[0]?.id??''),[identifier,setIdentifier]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 async function submit(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault();if(busy)return;setBusy(true);setMessage('');
  try{await unlockGate(gate,identifier,onDuty);setMessage(identifier.trim()?'Gate and selected room/roll limits cleared.':'Gate-wide limits cleared.');setIdentifier('');await onUnlocked();}
  catch(error){setMessage(error instanceof Error?error.message:'Unable to unlock this gate. Try again.');}
  finally{setBusy(false);}
 }
 return <div className="panel">
  <h2>Unlock gate</h2>
  <p className="small mute">Check the student’s identity in person before clearing a lock. Enter their room or roll number to clear that limit too.</p>
  {!onDuty&&<p className="status-banner">Start duty on this phone before unlocking a gate.</p>}
  {!gates.length?<p className="mute">No gates are assigned to this hostel.</p>:<form onSubmit={submit}>
   <label>Gate<select value={gate} onChange={e=>setGate(e.target.value)} disabled={!onDuty||busy}>{gates.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
   <label>Room or roll number (optional)<input value={identifier} onChange={e=>setIdentifier(e.target.value)} maxLength={80} autoComplete="off" disabled={!onDuty||busy}/></label>
   <p className="small mute">Leave blank to clear only gate-wide limits. Each unlock is recorded.</p>
   <button className="primary block" disabled={!onDuty||busy||!gate}>{busy?'Unlocking…':'Unlock gate'}</button>
  </form>}
  {message&&<p className="status-banner" role="status">{message}</p>}
 </div>;
}
