import { useEffect, useState, useCallback } from 'react';
export class ApiError extends Error{constructor(public status:number,public code:string,message:string){super(message)}}
const mutations=new Set<Promise<unknown>>();
export const authChanged=()=>window.dispatchEvent(new Event('hostelmate:auth-changed'));
export const settleMutations=()=>Promise.allSettled([...mutations]);
async function boundedFetch(url:string,options:RequestInit={}){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
 try{
  const response=await fetch(url,{...options,signal:controller.signal});
  const data=response.status===204?null:await response.json().catch(error=>{if(controller.signal.aborted)throw error;return null;});
  return {ok:response.ok,status:response.status,data};
 }finally{clearTimeout(timer);}
}
// The server answers `auth_busy` when every password-checking slot is taken, before it changes anything, so these
// two requests are safe to send again. Waits grow and are randomised so a crowd does not come back all at once.
const BUSY_RETRY=new Set(['/api/auth/login','/api/auth/password']),BUSY_TRIES=3;
const busyWait=(tries:number)=>new Promise<void>(resolve=>setTimeout(resolve,1000*2**tries*(1+Math.random())));
let csrf:Promise<string>|null=null;
const token=()=>csrf??=boundedFetch('/api/auth/csrf',{credentials:'same-origin'}).then(async r=>{if(!r.ok)throw new Error('Could not prepare request.');if(typeof r.data?.token!=='string')throw new Error('Could not prepare request.');return r.data.token as string;}).catch(e=>{csrf=null;throw e;});
export function api<T=any>(method:string,url:string,body?:unknown,headers:Record<string,string>={}):Promise<T>{
 const pending=(async()=>{
 const mutating=!['GET','HEAD','OPTIONS'].includes(method.toUpperCase());
 let busy=0;
 for(let attempt=0;attempt<2;attempt++){
  const proof=mutating?await token():undefined;
  const res=await boundedFetch(url,{method,credentials:'same-origin',headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(proof?{'X-CSRF-Token':proof}:{}),...headers},body:body!==undefined?JSON.stringify(body):undefined});
  const data=res.data;
  // Only retry a CSRF rejection: the server rejects it before any application side effect.
  if(res.status===403&&data?.error==='csrf_invalid'&&attempt===0){csrf=null;continue;}
  if(res.status===503&&data?.error==='auth_busy'&&BUSY_RETRY.has(url)&&busy<BUSY_TRIES){await busyWait(busy++);attempt--;continue;}
  if(!res.ok){if(res.status===401&&url!=='/api/me'&&url!=='/api/auth/login')authChanged();throw new ApiError(res.status,data?.error??'error',data?.message??'Something went wrong.');}return data as T;
 }
 throw new Error('Refresh the page and try again.');
 })();
 if(method!=='GET')mutations.add(pending);
 void pending.then(()=>mutations.delete(pending),()=>mutations.delete(pending));return pending;
}
const listeners=new Set<()=>void>();let stream:EventSource|null=null;
export function useLive<T>(url:string){
 const [data,setData]=useState<T|null>(null),[error,setError]=useState<string|null>(null);
 const load=useCallback(()=>api<T>('GET',url).then(d=>{setData(d);setError(null)}).catch(e=>setError(e.message)),[url]);
 useEffect(()=>{let active=true;const refresh=()=>{if(active)void load()};const visible=()=>{if(document.visibilityState==='visible')refresh()};refresh();listeners.add(refresh);
 if(!stream){stream=new EventSource('/api/stream');stream.onmessage=()=>listeners.forEach(fn=>fn());stream.onopen=()=>listeners.forEach(fn=>fn());stream.onerror=authChanged;stream.addEventListener('session-ended',authChanged);}
 const poll=setInterval(refresh,30_000);window.addEventListener('online',refresh);window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',visible);
 return()=>{active=false;listeners.delete(refresh);clearInterval(poll);window.removeEventListener('online',refresh);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',visible);if(!listeners.size){stream?.close();stream=null}};
 },[load]);return {data,error,reload:load};
}
export const fmt=(iso:string)=>new Date(iso).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
export const time=(iso:string)=>new Date(iso).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'numeric',minute:'2-digit'});
export const actionLabel=(a:string)=>a==='OUT_COLLEGE'?'Left for college':a==='IN_HOSTEL'?'Hostel return verified':a==='OUTPASS_DEPARTURE'?'Outpass departure verified':a==='OUTPASS_RETURN'?'Outpass check-in':a;
export const requestId=()=>{const a=new Uint8Array(16);crypto.getRandomValues(a);return 'evt_'+Array.from(a,x=>x.toString(16).padStart(2,'0')).join('')};
