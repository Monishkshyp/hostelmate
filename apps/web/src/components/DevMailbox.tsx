import {useEffect,useState} from 'react';
import {api} from '../api';
export function DevMailbox({email}:{email:string}){
 const [dev,setDev]=useState(false),[messages,setMessages]=useState<any[]>([]),[msg,setMsg]=useState('');
 useEffect(()=>{api('GET','/api/health').then(r=>setDev(r.env!=='production')).catch(()=>{})},[]);
 if(!dev)return null;
 return <details className="banner"><summary>Local demo mailbox</summary><p className="small mute">Demo messages are saved locally. Real email delivery is not connected.</p><button className="block" onClick={()=>api<any[]>('GET',`/api/dev/mailbox?email=${encodeURIComponent(email)}`).then(setMessages).catch(e=>setMsg(e.message))}>Show my demo messages</button>{msg&&<p className="small warn">{msg}</p>}{messages.map((m,i)=><p key={i} className="mail-body"><b>{m.subject}</b><br/>{m.body}</p>)}</details>
}
