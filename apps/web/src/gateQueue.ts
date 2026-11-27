// Gate events only: never store entered PINs or college passwords in the outbox.
export type QueuedEvent={id:string;kioskId:string;body:any;state:'pending'|'review';error?:string};
function open():Promise<IDBDatabase>{return new Promise((resolve,reject)=>{const r=indexedDB.open('hostelmate-gate-outbox',1);r.onupgradeneeded=()=>r.result.createObjectStore('events',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
async function transaction<T>(mode:IDBTransactionMode,work:(s:IDBObjectStore)=>IDBRequest<T>):Promise<T>{const db=await open();try{return await new Promise<T>((resolve,reject)=>{const tx=db.transaction('events',mode);let result:T;const r=work(tx.objectStore('events'));r.onsuccess=()=>{result=r.result};tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error??new Error('Local storage transaction failed'));});}finally{db.close()}}
export const listEvents=()=>transaction('readonly',s=>s.getAll()) as Promise<QueuedEvent[]>;
export const saveEvent=(e:QueuedEvent)=>transaction('readwrite',s=>s.put(e));
export const removeEvent=(id:string)=>transaction('readwrite',s=>s.delete(id));
