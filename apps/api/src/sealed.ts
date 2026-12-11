import crypto from 'node:crypto';
const key=(master:string,purpose:string)=>Buffer.from(crypto.hkdfSync('sha256',master,'hostelmate',purpose,32));
export function seal(master:string,purpose:string,id:string,value:string){
 const k=key(master,purpose),nonce=crypto.randomBytes(12);try{
  const c=crypto.createCipheriv('aes-256-gcm',k,nonce);c.setAAD(Buffer.from(id));
  return Buffer.concat([nonce,c.update(value,'utf8'),c.final(),c.getAuthTag()]).toString('base64url');
 }finally{k.fill(0);}
}
export function unseal(master:string,purpose:string,id:string,value:string){
 const k=key(master,purpose),bytes=Buffer.from(value,'base64url');try{
  if(bytes.length<28)throw new Error('Invalid encrypted envelope');
  const d=crypto.createDecipheriv('aes-256-gcm',k,bytes.subarray(0,12));d.setAAD(Buffer.from(id));d.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([d.update(bytes.subarray(12,-16)),d.final()]).toString('utf8');
 }finally{k.fill(0);}
}
