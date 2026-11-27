import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export interface Config {
  env: 'development' | 'production' | 'test';
  port: number;
  databaseUrl?: string;      // set => real PostgreSQL; unset => embedded PostgreSQL (PGlite) in dataDir
  dataDir: string;
  secret: string;            // HMAC key for OTPs, codes, PINs, kiosk keys, session tokens
  emailProvider: 'dev';      // only the development outbox exists so far
  webDist?: string;
  // Business constants (settled in the handoff unless noted)
  enrolmentCodeTtlMs: number;      // 5 minutes
  enrolmentSessionTtlMs: number;   // chosen: 30 minutes to complete setup at the kiosk after authorisation
  otpTtlMs: number;
  sessionTtlMs: number;
}

export function loadConfig(over: Partial<Config> = {}): Config {
  const env = (process.env.NODE_ENV as Config['env']) || 'development';
  const dataDir = over.dataDir ?? process.env.DATA_DIR ?? path.join(ROOT, '.local');
  let secret = over.secret ?? process.env.APP_SECRET;
  if (!secret) {
    if (env === 'production') throw new Error('APP_SECRET is required in production');
    // Development convenience: generate once, keep outside Git (.local is ignored).
    fs.mkdirSync(dataDir, { recursive: true });
    const f = path.join(dataDir, 'dev-secret');
    if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
    secret = fs.readFileSync(f, 'utf8').trim();
  }
  const webDist = path.join(ROOT, 'apps/web/dist');
  return {
    env, port: Number(process.env.PORT ?? 3000),
    databaseUrl: process.env.DATABASE_URL, dataDir, secret, emailProvider: 'dev',
    webDist: fs.existsSync(webDist) ? webDist : undefined,
    enrolmentCodeTtlMs: 5 * 60_000, enrolmentSessionTtlMs: 30 * 60_000,
    otpTtlMs: 10 * 60_000, sessionTtlMs: 30 * 24 * 3600_000,
    ...over,
  };
}
