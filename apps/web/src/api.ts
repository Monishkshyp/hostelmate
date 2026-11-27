import { useEffect, useState, useCallback } from 'react';
export class ApiError extends Error{constructor(public status:number,public code:string,message:string){super(message)}}
export async function api<T=any>(method:string,url:string,body?:unknown,headers:Record<string,string>={}):Promise<T>{
 const res=await fetch(url,{method,credentials:'same-origin',headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...headers},body:body!==undefined?JSON.stringify(body):undefined});
 const data=res.status===204?null:await res.json().catch(()=>null);
 if(!res.ok)throw new ApiError(res.status,data?.error??'error',data?.message??'Something went wrong.');return data as T;
}
const listeners=new Set<()=>void>();let stream:EventSource|null=null;
export function useLive<T>(url:string){
 const [data,setData]=useState<T|null>(null),[error,setError]=useState<string|null>(null);
 const load=useCallback(()=>api<T>('GET',url).then(d=>{setData(d);setError(null)}).catch(e=>setError(e.message)),[url]);
 useEffect(()=>{let active=true;const refresh=()=>{if(active)void load()};const visible=()=>{if(document.visibilityState==='visible')refresh()};refresh();listeners.add(refresh);
 if(!stream){stream=new EventSource('/api/stream');stream.onmessage=()=>listeners.forEach(fn=>fn());stream.onopen=()=>listeners.forEach(fn=>fn());}
 const poll=setInterval(refresh,30_000);window.addEventListener('online',refresh);window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',visible);
 return()=>{active=false;listeners.delete(refresh);clearInterval(poll);window.removeEventListener('online',refresh);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',visible);if(!listeners.size){stream?.close();stream=null}};
 },[load]);return {data,error,reload:load};
}
export const fmt=(iso:string)=>new Date(iso).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
export const time=(iso:string)=>new Date(iso).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'numeric',minute:'2-digit'});
export const actionLabel=(a:string)=>a==='OUT_COLLEGE'?'Left for college':a==='IN_HOSTEL'?'Hostel return verified':a==='OUTPASS_DEPARTURE'?'Outpass departure verified':a==='OUTPASS_RETURN'?'Outpass check-in':a;
export const requestId=()=>{const a=new Uint8Array(16);crypto.getRandomValues(a);return 'evt_'+Array.from(a,x=>x.toString(16).padStart(2,'0')).join('')};
