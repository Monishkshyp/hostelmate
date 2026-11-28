import crypto from 'node:crypto';
import type {FastifyInstance} from 'fastify';
import type {Config} from './config.ts';
import {hmac,randomToken} from './crypto.ts';

export const sessionCookie=(cfg:Config)=>cfg.env==='production'?'__Host-sid':'sid';
export function loopbackRequest(req:{raw:{socket:{remoteAddress?:string}}}){
 const address=req.raw.socket.remoteAddress?.replace(/^::ffff:/,'');
 return address==='::1'||address==='127.0.0.1';
}
/** A local reverse proxy must not turn a remote caller into a loopback mailbox caller. */
export function directLoopbackRequest(req:{raw:{socket:{remoteAddress?:string}};headers:Record<string,unknown>}){
 return loopbackRequest(req)&&!req.headers['x-forwarded-for']&&!req.headers.forwarded&&!req.headers['x-real-ip'];
}
export function installHttpSecurity(app:FastifyInstance,cfg:Config){
 const production=cfg.env==='production',cookieName=production?'__Host-csrf':'csrf';
 const sign=(nonce:string,sid:string)=>hmac(cfg.secret,'csrf',`${sid.length}:${sid}:${nonce}`);
 const valid=(token:unknown,sid:string)=>{
  if(typeof token!=='string'||!/^\d{13}\.[A-Za-z0-9_-]{43}\.[a-f0-9]{64}$/.test(token))return false;
  const [time,nonce,mac]=token.split('.'),age=Date.now()-Number(time);
  return age>=0&&age<3600_000&&crypto.timingSafeEqual(Buffer.from(mac,'hex'),Buffer.from(sign(time+'.'+nonce,sid),'hex'));
 };
 app.addHook('onRequest',async(req,reply)=>{
  reply.header('X-Content-Type-Options','nosniff').header('X-Frame-Options','DENY').header('Referrer-Policy','same-origin')
   .header('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
   .header('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  const deny=(code:string,message:string)=>reply.code(403).send({error:code,message});
  if(req.url.startsWith('/api/'))reply.header('Cache-Control','no-store');
  if(production){
   // Health probes disclose no application state and may arrive over the private HTTP hop.
   if(req.url==='/api/health')return;
   if(req.protocol!=='https')return reply.code(426).send({error:'https_required',message:'Use HTTPS.'});
   reply.header('Strict-Transport-Security','max-age=31536000');
   if(req.headers.host!==new URL(cfg.publicOrigin!).host)return deny('bad_host','Use the application address.');
  }
  const expected=cfg.publicOrigin??`${req.protocol}://${req.headers.host}`;
  if(req.headers.origin&&req.headers.origin!==expected)return deny('bad_origin','Use the application on its own origin.');
  if(req.headers['sec-fetch-site']==='cross-site'&&req.url.startsWith('/api/'))return deny('bad_origin','Cross-site API access is not allowed.');
  if(['GET','HEAD','OPTIONS'].includes(req.method)||!req.url.startsWith('/api/'))return;
  // Gate requests authenticate with a non-cookie bearer key, never ambient browser authority.
  if(req.routeOptions.url?.startsWith('/api/gate/')&&typeof req.headers['x-kiosk-key']==='string')return;
  const token=req.headers['x-csrf-token'],sid=req.cookies[sessionCookie(cfg)]??'';
  if(token!==req.cookies[cookieName]||!valid(token,sid))return deny('csrf_invalid','Refresh the page and try again.');
 });
 app.get('/api/auth/csrf',async(req,reply)=>{
  const sid=req.cookies[sessionCookie(cfg)]??'',existing=req.cookies[cookieName];
  const nonce=Date.now()+'.'+randomToken(),token=valid(existing,sid)?existing!:nonce+'.'+sign(nonce,sid);
  reply.setCookie(cookieName,token,{httpOnly:true,secure:production,sameSite:'strict',path:'/',maxAge:3600});
  return {token,developmentMailbox:!production&&cfg.env==='development'&&cfg.devMailboxEnabled&&directLoopbackRequest(req)};
 });
}
