import { api } from './api';

/** Phone notifications (Web Push). Every step is optional; the in-app inbox keeps working without it. */
export type PushState='unsupported'|'install-first'|'denied'|'off'|'on';
const supported=()=>typeof window!=='undefined'&&'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window&&window.isSecureContext;
const ios=()=>/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const standalone=()=>matchMedia('(display-mode: standalone)').matches||(navigator as any).standalone===true;
const key=(b64:string)=>{const s=atob((b64+'='.repeat((4-b64.length%4)%4)).replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(s,c=>c.charCodeAt(0));};
async function registration(){return navigator.serviceWorker.getRegistration('/')}

export async function pushState():Promise<PushState>{
 if(!supported())return ios()&&!standalone()?'install-first':'unsupported';
 if(Notification.permission==='denied')return 'denied';
 const sub=await (await registration())?.pushManager.getSubscription();
 return sub&&Notification.permission==='granted'?'on':'off';
}
export async function enablePush(){
 if(await Notification.requestPermission()!=='granted')throw new Error('Notifications were not allowed. You can change this in your browser settings.');
 const reg=await navigator.serviceWorker.ready;
 const {publicKey}=await api<{publicKey:string}>('GET','/api/push/key');
 let sub=await reg.pushManager.getSubscription();
 if(sub&&!sameKey(sub,publicKey)){await sub.unsubscribe();sub=null;}
 try{sub??=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key(publicKey)});}
 catch{throw new Error('This browser could not turn on notifications. Use Chrome or Safari (not a private window) and allow notifications for this site.');}
 await api('POST','/api/push/subscribe',{subscription:sub.toJSON()});
}
function sameKey(sub:PushSubscription,publicKey:string){
 const k=sub.options?.applicationServerKey;if(!k)return true;
 const a=new Uint8Array(k as ArrayBuffer),b=key(publicKey);return a.length===b.length&&a.every((x,i)=>x===b[i]);
}
export async function disablePush(){
 const sub=await (await registration())?.pushManager.getSubscription();
 if(!sub)return;
 await api('POST','/api/push/unsubscribe',{endpoint:sub.endpoint}).catch(()=>{});
 await sub.unsubscribe();
}
/** On sign-in, re-link this phone's existing opt-in to the new session (guard sessions end every shift). */
export async function relinkPush(){
 try{if(!supported()||Notification.permission!=='granted')return;const sub=await (await registration())?.pushManager.getSubscription();if(sub)await api('POST','/api/push/subscribe',{subscription:sub.toJSON()});}catch{/* best effort */}
}
/** On sign-out, stop this browser receiving anything until someone opts in again. */
export async function forgetPush(){try{if(supported())await (await (await registration())?.pushManager.getSubscription())?.unsubscribe();}catch{/* best effort */}}
export const sendTestPush=()=>api<{queued:number}>('POST','/api/push/test');
