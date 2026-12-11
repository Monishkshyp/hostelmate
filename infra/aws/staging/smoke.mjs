// Bounded live checks against the fictional staging environment. Never print cookies or passwords.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const cfg=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const fixtures=JSON.parse(fs.readFileSync(cfg.accessFile,'utf8'));
const origin=cfg.publicOrigin;
assert.match(origin,/^https:\/\/[a-z0-9]+\.cloudfront\.net$/);
const results=[];
function session(){
 const jar=new Map();
 async function request(path,opts={}){
  const h={'origin':origin,...opts.headers};if(jar.size)h.cookie=[...jar].map(([k,v])=>k+'='+v).join('; ');
  const r=await fetch(origin+path,{...opts,headers:h,signal:opts.signal??AbortSignal.timeout(20000)});
  for(const raw of r.headers.getSetCookie()){
   const pair=raw.split(';',1)[0],i=pair.indexOf('=');jar.set(pair.slice(0,i),pair.slice(i+1));
  }
  return r;
 }
 async function post(path,data,extraHeaders={}){
  const c=await request('/api/auth/csrf');assert.equal(c.status,200);const {token}=await c.json();
  return request(path,{method:'POST',headers:{'content-type':'application/json','x-csrf-token':token,...extraHeaders},body:JSON.stringify(data)});
 }
 return {request,post};
}
async function login(email){
 const credential=fixtures.accounts.find(x=>x.email===email);assert.ok(credential,'Fictional credential missing');
 const s=session(),r=await s.post('/api/auth/login',credential);assert.equal(r.status,200,'Fictional login failed');
 const cookie=r.headers.getSetCookie().find(x=>x.startsWith('__Host-sid='));assert.ok(cookie,'Production session cookie missing');
 for(const part of ['Secure','HttpOnly','Path=/'])assert.ok(cookie.includes(part),'Cookie control missing');
 return s;
}
async function main(){
 let r=await fetch(origin,{signal:AbortSignal.timeout(20000)});assert.equal(r.status,200);assert.ok((await r.text()).includes('<html'));results.push('HTTPS shell');
 r=await fetch(origin.replace('https:','http:')+'/api/health',{redirect:'manual',signal:AbortSignal.timeout(15000)});assert.equal(r.status,403);results.push('HTTP refused at edge');
 const st=await login('alex@example.com');
 r=await st.request('/api/student/dashboard');assert.equal(r.status,200);assert.match(r.headers.get('cache-control')??'',/no-store/);assert.equal(r.headers.get('age'),null);results.push('Student login, secure cookie and uncached dashboard');
 r=await st.request('/api/admin/overview');assert.equal(r.status,403);results.push('Student denied admin API');
 r=await st.request('/api/dev/mailbox?email=alex%40example.com');assert.equal(r.status,404);results.push('No development mailbox');
 r=await st.post('/api/auth/login',{}, {'origin':'https://wrong-origin.invalid'});assert.equal(r.status,403);results.push('Cross-origin write refused');
 const guard=await login('anna.security@example.com');
 r=await guard.post('/api/security/gates/anna-gate-1/unlock',{identifier:'102'});assert.equal(r.status,403);results.push('Off-duty unlock refused');
 r=await guard.post('/api/security/start-duty',{});assert.equal(r.status,200);
 r=await guard.post('/api/security/gates/anna-gate-1/unlock',{identifier:'102'});assert.equal(r.status,200);
 r=await guard.post('/api/security/gates/ktm-gate-1/unlock',{});assert.equal(r.status,404);results.push('On-duty unlock and cross-hostel denial');
 r=await guard.request('/api/security/gates/anna-gate-1/unlock',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal(r.status,403);results.push('Write without CSRF refused');
 const ac=new AbortController();const stream=await st.request('/api/stream',{signal:ac.signal});assert.equal(stream.status,200);assert.match(stream.headers.get('content-type')??'',/text\/event-stream/);
 const reader=stream.body.getReader();const start=Date.now();let ticks=0;
 try{while(Date.now()-start<16000){let timer;let x;try{x=await Promise.race([reader.read(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('SSE heartbeat timeout')),32000);})]);}finally{clearTimeout(timer);}if(x.done)throw new Error('SSE ended early');ticks++;}}finally{ac.abort();await reader.cancel().catch(()=>{});}
 assert.ok(ticks>=2);results.push('SSE stayed open past 15 seconds with heartbeat');
 const report={checkedAt:new Date().toISOString(),publicOrigin:origin,passed:results};fs.writeFileSync(cfg.smokeReport,JSON.stringify(report,null,2)+'\n',{mode:0o600});
 console.log(JSON.stringify(report));
}
main().catch(()=>{console.error('Live staging smoke failed; credentials and response bodies suppressed.');console.error('Checks completed:',results.join('; '));process.exit(1);});
