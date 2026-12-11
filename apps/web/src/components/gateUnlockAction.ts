import {api} from '../api';

export async function unlockGate(gateId:string,identifier:string,onDuty:boolean){
 if(!onDuty)throw new Error('Start duty on this phone before unlocking a gate.');
 if(!/^[a-zA-Z0-9_-]{1,64}$/.test(gateId))throw new Error('Choose a gate.');
 const value=identifier.trim();
 if(value.length>80)throw new Error('Use a room or roll number of at most 80 characters.');
 return api('POST',`/api/security/gates/${encodeURIComponent(gateId)}/unlock`,value?{identifier:value}:{});
}
