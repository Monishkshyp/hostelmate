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

export async function hashPassword(pw: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await new Promise<Buffer>((res, rej) => crypto.scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => e ? rej(e) : res(k)));
  return `scrypt$16384$8$1$${salt.toString('base64')}$${key.toString('base64')}`;
}
export async function verifyPassword(pw: string, stored: string | null): Promise<boolean> {
  if (!stored) { await hashPassword(pw); return false; } // keep timing similar
  const [, N, r, p, salt, hash] = stored.split('$');
  const key = await new Promise<Buffer>((res, rej) => crypto.scrypt(pw, Buffer.from(salt, 'base64'), 64, { N: +N, r: +r, p: +p }, (e, k) => e ? rej(e) : res(k)));
  const want = Buffer.from(hash, 'base64');
  return key.length === want.length && crypto.timingSafeEqual(key, want);
}

// Simple in-memory limiter (single instance; move to the database before running several instances).
export class Limiter {
  private hits = new Map<string, number[]>();
  constructor(private max: number, private windowMs: number) {}
  blocked(key: string): boolean {
    const now = Date.now(); const arr = (this.hits.get(key) ?? []).filter(t => now - t < this.windowMs);
    this.hits.set(key, arr); return arr.length >= this.max;
  }
  fail(key: string) { const a = this.hits.get(key) ?? []; a.push(Date.now()); this.hits.set(key, a); }
  reset(key: string) { this.hits.delete(key); }
}
