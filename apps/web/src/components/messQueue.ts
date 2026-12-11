// Durable record of one mess announcement that has not been acknowledged by the server yet.
// The server de-duplicates by (hostel, clientId), so retrying the same record can never announce twice.
// A record expires after ten minutes so a "ready" notice is never sent long after the meal started.
export type PendingMess={meal:string;id:string;again:boolean;at:number;scope:string};
export type KV={getItem(k:string):string|null;setItem(k:string,v:string):void;removeItem(k:string):void};
export const PENDING_KEY='hostelmate.mess.pending';
export const MAX_AGE_MS=10*60_000;
const MEALS=['breakfast','lunch','dinner'];
const valid=(p:any):p is PendingMess=>!!p&&MEALS.includes(p.meal)&&typeof p.id==='string'&&/^[-\w]{8,64}$/.test(p.id)&&typeof p.again==='boolean'&&Number.isFinite(p.at)&&typeof p.scope==='string';
export function savePending(store:KV,p:PendingMess){try{store.setItem(PENDING_KEY,JSON.stringify(p))}catch{/* storage unavailable: the in-memory retry still works while the screen is open */}}
export function clearPending(store:KV){try{store.removeItem(PENDING_KEY)}catch{/* ignore */}}
/** Returns the record to retry, or why there is none. Records for another account/hostel or past their age limit are discarded. */
export function loadPending(store:KV,scope:string,now:number):{pending:PendingMess|null;expired:PendingMess|null}{
 let raw:string|null=null;try{raw=store.getItem(PENDING_KEY)}catch{return {pending:null,expired:null}}
 if(!raw)return {pending:null,expired:null};
 let p:unknown;try{p=JSON.parse(raw)}catch{clearPending(store);return {pending:null,expired:null}}
 if(!valid(p)){clearPending(store);return {pending:null,expired:null}}
 if(p.scope!==scope){clearPending(store);return {pending:null,expired:null}}
 if(now-p.at>MAX_AGE_MS||p.at>now+60_000){clearPending(store);return {pending:null,expired:p}}
 return {pending:p,expired:null};
}
/** retry = keep the record and try again; confirm = ask the person; drop = permanent failure, show it and forget it. */
export function classifyFailure(e:{status?:number;code?:string}):'retry'|'confirm'|'drop'{
 if(typeof e.status!=='number')return 'retry';          // offline, timeout or aborted request
 if(e.code==='confirm_again')return 'confirm';
 if(e.status===429||e.status>=500)return 'retry';
 return 'drop';                                          // 400/401/403/404/409: retrying cannot help
}
