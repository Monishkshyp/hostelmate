import crypto from 'node:crypto';
import {Secret,TOTP} from 'otpauth';

// Purpose-separated encryption key. The server master key must be protected/backed up separately.
const encryptionKey=(master:string)=>crypto.hkdfSync('sha256',master,'hostelmate','admin-mfa-encryption-v1',32);
export function encryptMfa(master:string,accountId:string,value:string){
 const nonce=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',encryptionKey(master),nonce);
 cipher.setAAD(Buffer.from('admin-mfa:'+accountId));
 const body=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
 return [nonce,cipher.getAuthTag(),body].map(b=>b.toString('base64url')).join('.');
}
export function decryptMfa(master:string,accountId:string,value:string){
 const [iv,tag,body,...extra]=value.split('.');if(extra.length||!iv||!tag||!body)throw new Error('Invalid encrypted MFA secret');
 const decipher=crypto.createDecipheriv('aes-256-gcm',encryptionKey(master),Buffer.from(iv,'base64url'));
 decipher.setAAD(Buffer.from('admin-mfa:'+accountId));decipher.setAuthTag(Buffer.from(tag,'base64url'));
 return Buffer.concat([decipher.update(Buffer.from(body,'base64url')),decipher.final()]).toString('utf8');
}
export const newMfaSecret=()=>new Secret({size:20}).base32;
export const totp=(secret:string,label='administrator')=>new TOTP({issuer:'Hostel Mate',label,algorithm:'SHA1',digits:6,period:30,secret});
export function verifyTotp(secret:string,code:unknown,lastCounter:number,now=Date.now()){
 if(typeof code!=='string'||!/^\d{6}$/.test(code))return null;
 const token=totp(secret),delta=token.validate({token:code,timestamp:now,window:1,afterCounter:lastCounter});
 return delta===null?null:token.counter({timestamp:now})+delta;
}
export const newRecoveryCodes=()=>Array.from({length:10},()=>crypto.randomBytes(16).toString('hex').match(/.{1,8}/g)!.join('-'));
export const normalizeRecovery=(s:unknown)=>typeof s==='string'?s.trim().toLowerCase().replaceAll('-',''):'';
