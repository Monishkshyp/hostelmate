import type {FastifyInstance} from 'fastify';
import type {Db,Q} from './db.ts';
export function installMonitoring(app:FastifyInstance,db:Db){
 const pending=new Set<Promise<unknown>>();
 app.addHook('onResponse',async(req,reply)=>{
  const status=reply.statusCode,route=req.routeOptions.url??'';
  const event=status>=500?'server_error':status===429?(route.startsWith('/api/gate/')?'gate_throttled':'auth_throttled'):
   status===401&&route==='/api/auth/login'?'login_failed':status===401&&route.startsWith('/api/auth/mfa/')?'mfa_failed':status===403?'access_denied':null;
  if(!event)return;
  const work=db.query(`INSERT INTO security_counters(bucket,event,hits) VALUES(date_trunc('hour',clock_timestamp(),'UTC'),$1,1)
   ON CONFLICT(bucket,event) DO UPDATE SET hits=security_counters.hits+1`,[event]).catch(()=>app.log.error('Security counter write failed'));
  pending.add(work);try{await work;}finally{pending.delete(work);}
 });
 app.addHook('onClose',async()=>{await Promise.allSettled([...pending]);});
}
export async function recordSecurityEvent(db:Db,event:'otp_failed'){
 await db.query(`INSERT INTO security_counters(bucket,event,hits) VALUES(date_trunc('hour',clock_timestamp(),'UTC'),$1,1)
   ON CONFLICT(bucket,event) DO UPDATE SET hits=security_counters.hits+1`,[event]);
}
export async function securitySummary(q:Q){
 const counts=(await q.query(`SELECT event,sum(hits)::text total,coalesce(sum(hits) FILTER(WHERE bucket>=date_trunc('hour',clock_timestamp(),'UTC')),0)::text recent FROM security_counters
   WHERE bucket>=date_trunc('hour',clock_timestamp(),'UTC')-interval '23 hours' GROUP BY event ORDER BY event`)).rows;
 const mail=(await q.query(`SELECT count(*) FILTER(WHERE status='failed')::int failed,count(*) FILTER(WHERE status IN ('pending','sending'))::int queued,
   count(*) FILTER(WHERE status IN ('pending','sending') AND created_at<clock_timestamp()-interval '5 minutes')::int delayed FROM email_outbox`)).rows[0];
 const totals=Object.fromEntries(counts.map(c=>[c.event,{last24Hours:Number(c.total),currentHour:Number(c.recent)}]));
 const alerts:Array<{code:string;message:string}>=[];
 if((totals.server_error?.currentHour??0)>0)alerts.push({code:'server_error',message:'Server errors need investigation.'});
 if((totals.auth_throttled?.currentHour??0)>=5)alerts.push({code:'auth_throttled',message:'Repeated sign-in limits reached this hour.'});
 if((totals.otp_failed?.currentHour??0)>=10)alerts.push({code:'otp_failures',message:'Repeated email verification failures need review.'});
 if((totals.gate_throttled?.currentHour??0)>0)alerts.push({code:'gate_throttled',message:'A gate PIN limit was reached this hour.'});
 if(mail.failed||mail.delayed)alerts.push({code:'mail_delivery',message:'Credential emails need delivery review.'});
 return {window:'Current database hour and last 24 hourly buckets',counts:totals,mail,alerts,externalAlertsConfigured:false,offDeviceBackupConfigured:false};
}
