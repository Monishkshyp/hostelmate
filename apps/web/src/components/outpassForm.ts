export interface OutpassFields {
 day:string;timeOut:string;timeIn:string;contactPhone:string;destination:string;purpose:string;companionName:string;companionPhone:string;
}
export type OutpassField=keyof OutpassFields;
export type OutpassErrors=Partial<Record<OutpassField,string>>;
const validTime=(s:string)=>/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s);
export const outpassDay=(now:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
export function departureClosed(day:string,now:string){return +new Date(now)>+new Date(`${day}T19:30:00+05:30`);}
export function validateOutpass(fields:OutpassFields,now:string):OutpassErrors{
 const errors:OutpassErrors={},phone=(s:string)=>/^\+?\d{10,15}$/.test(s.replace(/[ ()-]/g,''));
 if(!phone(fields.contactPhone))errors.contactPhone='Enter a contact number with 10–15 digits.';
 if(!fields.destination.trim()||fields.destination.trim().length>120)errors.destination='Enter a place (up to 120 characters).';
 if(!fields.purpose.trim()||fields.purpose.trim().length>500)errors.purpose='Enter the purpose of your trip (up to 500 characters).';
 const date=new Date(`${fields.day}T00:00:00Z`),validDate=/^\d{4}-\d{2}-\d{2}$/.test(fields.day)&&Number.isFinite(+date)&&date.toISOString().slice(0,10)===fields.day;
 if(!validDate)errors.day='Choose a valid date.';
 else if(fields.day<outpassDay(now))errors.day='Choose today or a future date.';
 else if(departureClosed(fields.day,now))errors.day='Departures for this date have closed at 7:30 PM. Choose a future date.';
 if(!validTime(fields.timeOut))errors.timeOut='Choose a departure time.';
 else if(fields.timeOut>'19:30')errors.timeOut='Departure must be at or before 7:30 PM.';
 else if(validDate&&+new Date(`${fields.day}T${fields.timeOut}:00+05:30`)<+new Date(now))errors.timeOut='Departure time has already passed. Choose a future time.';
 if(!validTime(fields.timeIn))errors.timeIn='Choose a return time.';
 else if(fields.timeIn>'21:00')errors.timeIn='Planned return must be at or before 9 PM.';
 else if(validTime(fields.timeOut)&&fields.timeIn<=fields.timeOut)errors.timeIn='Return must be after departure on the same day.';
 else if(validDate&&+new Date(`${fields.day}T${fields.timeIn}:00+05:30`)<=+new Date(now))errors.timeIn='Choose a return time that has not passed.';
 const name=fields.companionName.trim(),contact=fields.companionPhone.trim();
 if(name.length>100)errors.companionName='Use up to 100 characters for the accompanying person’s name.';
 if(name&&!contact)errors.companionPhone='Enter their contact number, or leave both accompanying-person fields empty.';
 else if(contact&&!phone(contact))errors.companionPhone='Enter their contact number with 10–15 digits.';
 if(contact&&!name)errors.companionName='Enter their name, or leave both accompanying-person fields empty.';
 return errors;
}
