export const clockLabel=(time:string,delay=0)=>{
 const [h,m]=time.split(':').map(Number),total=h*60+m+delay,hh=Math.floor(total/60)%24,mm=total%60;
 return `${hh%12||12}:${String(mm).padStart(2,'0')} ${hh<12?'AM':'PM'}`;
};
export const kindLabel=(kind:string)=>kind==='regular'?'Regular bus':'Extra bus';
/** Plain-words status with a tone, for both students and the in-charge. */
export function busChip(trip:{status:string;kind:string;delayMinutes:number}):{text:string;tone:'ok'|'warn'|'bad'|'grey'}{
 if(trip.status==='cancelled')return {text:'Cancelled',tone:'bad'};
 if(trip.status==='arrived')return {text:'Arrived',tone:'grey'};
 if(trip.status==='departed')return {text:'Left',tone:'grey'};
 if(trip.delayMinutes>0)return {text:`Delayed ${trip.delayMinutes} min`,tone:'warn'};
 if(trip.status==='confirmed')return {text:'Confirmed',tone:'ok'};
 return {text:'Waiting for demand',tone:'warn'};
}
export const closedCopy:Record<string,string>={cancelled:'This bus is cancelled.',departed:'This bus has left.',arrived:'This bus has arrived.',cutoff:'Booking closed 20 minutes before departure.',full:'This bus is full.'};
