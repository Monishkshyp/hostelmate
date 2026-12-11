import {useLive} from '../api';
export function SecurityStatus({bare=false}:{bare?:boolean}={}){
 const {data,error,reload}=useLive<any>('/api/admin/security');
 const Wrap=bare?'div':'section';return <Wrap className={bare?undefined:"panel"}>{!bare&&<h2>Security and recovery</h2>}{!data?<><p className="small mute">{error??'Checking security activity…'}</p><button onClick={()=>reload()}>Retry</button></>:<>
  <p className="small mute">Failed sign-ins in the last 24 hours: {data.counts.login_failed?.last24Hours??0}</p>
  {data.alerts.length?data.alerts.map((a:any)=><p className="status-banner" key={a.code}>{a.message}</p>):<p className="small mute">No threshold alerts in the current hour.</p>}
  <p className="small mute">Credential emails: {data.mail.queued} queued · {data.mail.failed} failed</p>
  <p className="small mute">External alerts and off-device backups need deployment setup. This panel does not certify that a backup exists.</p>
 </>}</Wrap>;
}
