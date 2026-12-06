// Pure helpers for the Student Home. They only reshape data the API already returns; no business rules live here.
const IST='Asia/Kolkata';
export function greetingFor(nowIso:string):string{
 const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:IST,hour:'numeric',hourCycle:'h23'}).format(new Date(nowIso)));
 return hour<5?'Good night':hour<12?'Good morning':hour<17?'Good afternoon':hour<22?'Good evening':'Good night';
}
export const dateLabel=(nowIso:string)=>new Intl.DateTimeFormat('en-GB',{timeZone:IST,weekday:'long',day:'numeric',month:'long'}).format(new Date(nowIso));
export function sourceFor(kind:string):string{
 if(kind==='mess')return 'Mess';
 if(kind==='transport')return 'Bus';
 if(kind==='parcel'||kind==='followup'||kind==='declaration')return 'Security';
 if(kind==='complaint')return 'Complaints';
 if(kind.startsWith('outpass'))return 'Outpass';
 if(kind.endsWith('_reminder'))return 'Reminder';
 return 'Hostel';
}
export interface DayEntry{id:string;source:string;at:string;title:string;summary:string;detail:string;unread:boolean;fromNotice:boolean;complaint?:{id:string;status:string}}
const istDay=(iso:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:IST}).format(new Date(iso));
/** Student-facing label and colour for a complaint status. "Submitted" is shown as "Sent". */
export function complaintChip(status:string):{label:string;tone:'amber'|'green'|'blue'|'red'|'grey';live:boolean}{
 switch(status){
  case 'Submitted':return {label:'Sent',tone:'amber',live:true};
  case 'Acknowledged':return {label:'Acknowledged',tone:'green',live:true};
  case 'Work in progress':return {label:'In progress',tone:'blue',live:true};
  case 'Reopen requested':return {label:'Reopen requested',tone:'red',live:true};
  case 'Resolved':return {label:'Resolved',tone:'grey',live:false};
  default:return {label:status,tone:'grey',live:false};
 }
}
export function dayEntries(notices:any[],events:any[],label:(action:string)=>string,limit=3,complaints:any[]=[],nowIso:string=new Date().toISOString()):DayEntry[]{
 const today=istDay(nowIso);
 // Complaints get their own rows (with a status chip), so their inbox notices are not repeated here.
 const fromComplaints:DayEntry[]=complaints.filter(c=>c.status!=='Resolved'||istDay(c.updatedAt)===today).slice(0,3).map(c=>({id:`c-${c.id}`,source:'Complaint',at:c.updatedAt??c.createdAt,title:c.title,summary:c.studentUpdate||c.description||'',detail:c.studentUpdate||c.description||'',unread:false,fromNotice:false,complaint:{id:c.id,status:c.status}}));
 const fromNotices:DayEntry[]=notices.filter(n=>n.visible&&n.kind!=='complaint'&&n.kind!=='mess').map(n=>({id:`n-${n.id}`,source:sourceFor(String(n.kind??'')),at:n.createdAt,title:n.title,summary:n.body??'',detail:n.body??'',unread:!n.read,fromNotice:true}));
 const fromEvents:DayEntry[]=events.slice(0,limit).map(e=>({id:`e-${e.id}`,source:'Security',at:e.occurredAt,title:label(e.action),summary:e.flags?.reviewRequired?'Needs staff review.':`Verified by ${String(e.verificationMethod??'gate').toLowerCase()}.`,detail:`Recorded at the hostel gate.${e.flags?.reviewRequired?' Staff will review this record.':''}`,unread:false,fromNotice:false}));
 const others=[...fromNotices,...fromEvents].sort((a,b)=>+new Date(b.at)-+new Date(a.at)).slice(0,limit);
 return [...others,...fromComplaints].sort((a,b)=>+new Date(b.at)-+new Date(a.at));
}
export function splitTime(text:string):{clock:string;period:string}{
 const m=/^(\d{1,2}:\d{2})\s*([ap]m)$/i.exec(text.trim());
 return m?{clock:m[1],period:m[2].toUpperCase()}:{clock:text,period:''};
}

const dayMs=(d:string)=>Date.parse(`${d}T00:00:00Z`);
const shiftDay=(d:string,by:number)=>new Date(dayMs(d)+by*86_400_000).toISOString().slice(0,10);
/** "Today", "Yesterday", otherwise "Sun, 29 Nov" (calendar days are IST dates, compared as plain dates). */
export function dayLabel(day:string,today:string){
 if(day===today)return 'Today';
 if(day===shiftDay(today,-1))return 'Yesterday';
 return new Date(dayMs(day)).toLocaleDateString('en-IN',{timeZone:'UTC',weekday:'short',day:'numeric',month:'short'});
}
/** Today first, then each of the previous 6 days, then any older days that have records (newest first). */
export function dayOptions(today:string,days:{day:string;count:number}[]){
 const counts=new Map(days.map(d=>[d.day,d.count]));
 const week=Array.from({length:7},(_,i)=>shiftDay(today,-i));
 const older=days.map(d=>d.day).filter(d=>d<week[6]&&d<=today).sort().reverse();
 return [...week,...older].map(day=>({day,label:dayLabel(day,today),count:counts.get(day)??0}));
}

export type Tone='blue'|'amber'|'purple'|'teal'|'red'|'grey';
/** What kind of notice this is, in plain words, with an icon and colour so the inbox can be scanned without reading. */
export function noticeCategory(kind:string):{label:string;tone:Tone;icon:string}{
 if(kind==='complaint')return {label:'Complaint',tone:'blue',icon:'chat'};
 if(kind==='mess')return {label:'Mess',tone:'amber',icon:'meal'};
 if(kind==='transport')return {label:'Bus',tone:'teal',icon:'bus'};
 if(kind==='parcel')return {label:'Parcel',tone:'purple',icon:'parcel'};
 if(kind==='declaration')return {label:'Staying back',tone:'teal',icon:'calendar'};
 if(kind==='followup')return {label:'Follow-up',tone:'red',icon:'warning'};
 if(kind.startsWith('outpass'))return {label:'Outpass',tone:'red',icon:'exit'};
 if(kind.endsWith('_reminder'))return {label:'Reminder',tone:'grey',icon:'clock'};
 return {label:'Update',tone:'grey',icon:'inbox'};
}
/** IST calendar day (YYYY-MM-DD) of an instant. */
export const istDayOf=(iso:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:IST}).format(new Date(iso));
