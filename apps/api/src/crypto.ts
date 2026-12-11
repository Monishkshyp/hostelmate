import crypto from 'node:crypto';

export const hmac = (secret: string, purpose: string, value: string) =>
  crypto.createHmac('sha256', secret).update(purpose + '\0' + value).digest('hex');

export const randomToken = () => crypto.randomBytes(32).toString('base64url');

export function numericCode(digits: number): string {
  return String(crypto.randomInt(0, 10 ** digits)).padStart(digits, '0');
}
const WEAK = new Set(['000000', '111111', '222222', '333333', '444444', '555555', '666666', '777777', '888888', '999999', '123456', '654321', '121212']);
export function gatePin(): string { let p: string; do { p = numericCode(6); } while (WEAK.has(p)); return p; }

// Enrolment code: 8 chars, no look-alikes, shown as XXXX-XXXX
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function enrolmentCode(): string {
  let s = ''; for (let i = 0; i < 8; i++) s += ALPHABET[crypto.randomInt(0, ALPHABET.length)];
  return s;
}
export const normaliseCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

// Policy version is encoded in the PHC hash. Verification accepts only explicitly supported costs,
// so a malformed database value cannot request arbitrary CPU or memory allocation.
export const PASSWORD_MAX_LENGTH = 200;
const ARGON_MEMORY = 19456, ARGON_PASSES = 2, ARGON_PARALLELISM = 1;
const PHC_PREFIX = `$argon2id$v=19$m=${ARGON_MEMORY},t=${ARGON_PASSES},p=${ARGON_PARALLELISM}$`;
const validPasswordInput = (pw: unknown): pw is string => typeof pw === 'string' && pw.length > 0 && pw.length <= PASSWORD_MAX_LENGTH;
export class AuthBusyError extends Error {constructor(){super('Authentication capacity reached');}}
let active=0;const waiting:Array<()=>void>=[];
export async function passwordWork<T>(fn:()=>Promise<T>):Promise<T>{
  if(active>=4){if(waiting.length>=16)throw new AuthBusyError();await new Promise<void>(resolve=>waiting.push(resolve));}else active++;
  try{return await fn();}finally{const next=waiting.shift();if(next)next();else active--;}
}
function argon(pw: string, salt: Buffer): Promise<Buffer> {
  if (typeof crypto.argon2 !== 'function') throw new Error('Password hashing requires Node.js 24.7 or newer.');
  return passwordWork(()=>new Promise<Buffer>((resolve,reject)=>crypto.argon2('argon2id', {
    message:pw, nonce:salt, memory:ARGON_MEMORY, passes:ARGON_PASSES,
    parallelism:ARGON_PARALLELISM, tagLength:32,
  },(error,key)=>error?reject(error):resolve(key))));
}
const encode = (value: Buffer) => value.toString('base64').replace(/=+$/,'');
function decode(value: string, bytes: number): Buffer | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const decoded=Buffer.from(value,'base64');
  return decoded.length===bytes && encode(decoded)===value.replace(/=+$/,'') ? decoded:null;
}
export async function hashPassword(pw: string): Promise<string> {
  if (!validPasswordInput(pw)) throw new RangeError('Password length is invalid.');
  const salt=crypto.randomBytes(16),key=await argon(pw,salt);
  try{return `${PHC_PREFIX}${encode(salt)}$${encode(key)}`;}finally{key.fill(0);}
}
export const passwordNeedsUpgrade = (stored: string) => stored.startsWith('scrypt$');
export async function verifyPassword(pw: string, stored: string | null): Promise<boolean> {
  if (!validPasswordInput(pw)) return false;
  if (!stored) {
    // Unknown accounts still pay the normal hashing cost, without creating an account or storing a hash.
    const dummy=await argon(pw,Buffer.alloc(16));dummy.fill(0);return false;
  }
  let key:Buffer,want:Buffer|null;
  if(stored.startsWith(PHC_PREFIX)){
    const parts=stored.slice(PHC_PREFIX.length).split('$');if(parts.length!==2)return false;
    const salt=decode(parts[0],16);want=decode(parts[1],32);if(!salt||!want)return false;
    key=await argon(pw,salt);
  }else{
    // Only the exact historic format our app issued is accepted; no attacker-controlled work factors.
    const parts=stored.split('$');if(parts.length!==6 || parts[0]!=='scrypt' || parts[1]!=='16384' || parts[2]!=='8' || parts[3]!=='1')return false;
    const salt=decode(parts[4],16);want=decode(parts[5],64);if(!salt||!want)return false;
    key=await passwordWork(()=>new Promise<Buffer>((resolve,reject)=>crypto.scrypt(pw,salt,64,{N:16384,r:8,p:1},(error,value)=>error?reject(error):resolve(value))));
  }
  try{return crypto.timingSafeEqual(key,want);}finally{key.fill(0);}
}
