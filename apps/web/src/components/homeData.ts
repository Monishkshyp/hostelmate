// Pure helpers for the Student Home. They only reshape data the API already returns; no business rules live here.
const IST='Asia/Kolkata';
export function greetingFor(nowIso:string):string{
 const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:IST,hour:'numeric',hourCycle:'h23'}).format(new Date(nowIso)));
 return hour<5?'Good night':hour<12?'Good morning':hour<17?'Good afternoon':hour<22?'Good evening':'Good night';
}
export const dateLabel=(nowIso:string)=>new Intl.DateTimeFormat('en-GB',{timeZone:IST,weekday:'long',day:'numeric',month:'long'}).format(new Date(nowIso));
export function sourceFor(kind:string):string{
 if(kind==='mess')return 'Mess';
 if(kind==='parcel'||kind==='followup'||kind==='declaration')return 'Security';
 if(kind==='complaint')return 'Complaints';
 if(kind.startsWith('outpass'))return 'Outpass';
 if(kind.endsWith('_reminder'))return 'Reminder';
 return 'Hostel';
}
export interface DayEntry{id:string;source:string;at:string;title:string;summary:string;detail:string;unread:boolean;fromNotice:boolean}
export function dayEntries(notices:any[],events:any[],label:(action:string)=>string,limit=3):DayEntry[]{
 const fromNotices:DayEntry[]=notices.filter(n=>n.visible).map(n=>({id:`n-${n.id}`,source:sourceFor(String(n.kind??'')),at:n.createdAt,title:n.title,summary:n.body??'',detail:n.body??'',unread:!n.read,fromNotice:true}));
 const fromEvents:DayEntry[]=events.slice(0,limit).map(e=>({id:`e-${e.id}`,source:'Security',at:e.occurredAt,title:label(e.action),summary:e.flags?.reviewRequired?'Needs staff review.':`Verified by ${String(e.verificationMethod??'gate').toLowerCase()}.`,detail:`Recorded at the hostel gate.${e.flags?.reviewRequired?' Staff will review this record.':''}`,unread:false,fromNotice:false}));
 return [...fromNotices,...fromEvents].sort((a,b)=>+new Date(b.at)-+new Date(a.at)).slice(0,limit);
}
export function splitTime(text:string):{clock:string;period:string}{
 const m=/^(\d{1,2}:\d{2})\s*([ap]m)$/i.exec(text.trim());
 return m?{clock:m[1],period:m[2].toUpperCase()}:{clock:text,period:''};
}
