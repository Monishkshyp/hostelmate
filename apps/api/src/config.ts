import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { validateCollegeNetworks } from './clientNetwork.ts';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export interface Config {
  env: 'development' | 'production' | 'test';
  port: number;
  databaseUrl?: string;      // set => real PostgreSQL; unset => embedded PostgreSQL (PGlite) in dataDir
  dataDir: string;
  secret: string;            // HMAC key for OTPs, codes, PINs, kiosk keys, session tokens
  emailProvider: 'dev' | 'ses';
  devMailboxEnabled: boolean;
  publicOrigin?: string;
  trustedProxies?: string[];
  /** Public address ranges the college's own network uses; many students share them, so they get higher per-network limits. */
  collegeNetworks?: string[];
  /** Temporary staging diagnostic only (see docs/CLIENT-IP-CHECK.md). Absent in normal releases. */
  ipProbeKey?: string;
  databaseCaFile?: string;
  emailFrom?: string;
  /** Emails started per second. Keep at or below the SES account's own maximum send rate (1 in the SES sandbox). */
  emailMaxPerSecond?: number;
  awsRegion?: string;
  webDist?: string;
  // Business constants (settled in the handoff unless noted)
  enrolmentCodeTtlMs: number;      // 5 minutes
  enrolmentSessionTtlMs: number;   // chosen: 30 minutes to complete setup at the kiosk after authorisation
  otpTtlMs: number;
  sessionTtlMs: number;
}

export function loadConfig(over: Partial<Config> = {}): Config {
  // Production is the safe default. Local walkthroughs must explicitly opt in with APP_ENV=development.
  const env = over.env ?? (process.env.APP_ENV === 'development' ? 'development' : 'production');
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
  const cfg:Config = {
    env, port: Number(process.env.PORT ?? 3000),
    databaseUrl: process.env.DATABASE_URL, dataDir, secret, emailProvider: (process.env.EMAIL_PROVIDER ?? 'dev') as Config['emailProvider'],
    devMailboxEnabled: process.env.DEV_MAILBOX_ENABLED === 'true',
    publicOrigin:process.env.PUBLIC_ORIGIN,trustedProxies:process.env.TRUSTED_PROXIES?.split(',').map(s=>s.trim()).filter(Boolean),ipProbeKey:process.env.STAGING_IP_PROBE_KEY||undefined,
    collegeNetworks:process.env.COLLEGE_NETWORKS?.split(',').map(s=>s.trim()).filter(Boolean),emailMaxPerSecond:Number(process.env.EMAIL_MAX_PER_SECOND||1),
    databaseCaFile:process.env.DB_CA_FILE,emailFrom:process.env.EMAIL_FROM,awsRegion:process.env.AWS_REGION??'ap-southeast-2',
    webDist: fs.existsSync(webDist) ? webDist : undefined,
    enrolmentCodeTtlMs: 5 * 60_000, enrolmentSessionTtlMs: 30 * 60_000,
    otpTtlMs: 10 * 60_000, sessionTtlMs: 30 * 24 * 3600_000,
    ...over,
  };
  validateConfig(cfg);return cfg;
}

export function validateConfig(cfg:Config){
  if(!['development','production','test'].includes(cfg.env)||!['dev','ses'].includes(cfg.emailProvider))throw new Error('Invalid environment/provider');
  for(const cidr of cfg.trustedProxies??[]){
    const [ip,bits,...extra]=cidr.split('/'),family=net.isIP(ip),n=Number(bits);
    if(!family||extra.length||(bits!==undefined&&(!/^\d+$/.test(bits)||n<(family===4?16:48)||n>(family===4?32:128))))throw new Error('TRUSTED_PROXIES requires explicit addresses or CIDRs no wider than /16 (IPv4) or /48 (IPv6)');
  }
  validateCollegeNetworks(cfg.collegeNetworks??[]);
  if(cfg.emailMaxPerSecond!==undefined&&(!Number.isInteger(cfg.emailMaxPerSecond)||cfg.emailMaxPerSecond<1||cfg.emailMaxPerSecond>50))throw new Error('EMAIL_MAX_PER_SECOND must be a whole number from 1 to 50');
  if(cfg.emailProvider==='ses'&&(!cfg.emailFrom||!/^\S+@\S+\.\S+$/.test(cfg.emailFrom)||/[\r\n]/.test(cfg.emailFrom)||!cfg.awsRegion))throw new Error('SES requires EMAIL_FROM and AWS_REGION');
  if(cfg.ipProbeKey&&!/^[A-Za-z0-9]{32,128}$/.test(cfg.ipProbeKey))throw new Error('STAGING_IP_PROBE_KEY must be 32-128 random letters/digits');
  if(cfg.env!=='production')return;
  if(!cfg.trustedProxies?.length)throw new Error('Production requires TRUSTED_PROXIES with the exact trusted proxy addresses or CIDRs');
  if(Buffer.byteLength(cfg.secret)<32)throw new Error('Production APP_SECRET must contain at least 32 bytes; generate it randomly');
  let origin:URL;try{origin=new URL(cfg.publicOrigin!);}catch{throw new Error('Production PUBLIC_ORIGIN is required');}
  if(origin.protocol!=='https:'||origin.origin!==cfg.publicOrigin)throw new Error('PUBLIC_ORIGIN must be an exact HTTPS origin');
  if(!cfg.databaseUrl)throw new Error('Production requires PostgreSQL DATABASE_URL');
}
