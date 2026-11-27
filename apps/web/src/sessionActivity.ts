/** Only foreground trusted interactions report activity; polling, focus and SSE do not. */
export function activityReporter(report:()=>Promise<unknown>,now:()=>number,visible:()=>boolean){
 let last=-Infinity;
 return (event:{isTrusted:boolean})=>{
  if(!event.isTrusted||!visible()||now()-last<60_000)return;
  last=now();void report().catch(()=>{});
 };
}
