import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadConfig} from '../src/config.ts';
import {openDb,migrate} from '../src/db.ts';
import {buildApp} from '../src/app.ts';

const KEY='a'.repeat(40),SECRET='ip-probe-only-fictional-secret-32-bytes';
async function app(t:any,over:any){
 const db=await openDb({memory:true,dataDir:'/tmp/ip-probe-unused'});await migrate(db);
 const a=await buildApp(loadConfig({env:'test',secret:SECRET,dataDir:'/tmp/ip-probe-unused',...over}),db);
 t.after(async()=>{await a.close();await db.close();});return a;
}
test('probe route does not exist unless the staging key is configured',async t=>{
 const a=await app(t,{});
 assert.equal((await a.inject({url:'/api/_ip-probe',headers:{'x-probe-key':KEY}})).statusCode,404);
});
test('probe needs the private key, is uncached, and reports only the trusted-proxy-derived address',async t=>{
 const a=await app(t,{ipProbeKey:KEY,trustedProxies:['10.42.10.0/24','10.42.11.0/24']});
 const hit=(headers:any,remoteAddress='10.42.10.5')=>a.inject({url:'/api/_ip-probe',remoteAddress,headers});
 assert.equal((await hit({})).statusCode,404);
 assert.equal((await hit({'x-probe-key':'wrong'})).statusCode,404);
 // viewer, CloudFront origin hop (inside trusted subnets), then ALB peer
 const ok=await hit({'x-probe-key':KEY,'x-forwarded-for':'203.0.113.9, 10.42.11.7'});
 assert.equal(ok.statusCode,200);assert.equal(ok.headers['cache-control'],'no-store');
 assert.deepEqual(ok.json(),{ip:'203.0.113.9'});
 // a client-forged leftmost value must never win over the real viewer address
 const forged=await hit({'x-probe-key':KEY,'x-forwarded-for':'198.51.100.77, 203.0.113.9, 10.42.11.7'});
 assert.deepEqual(forged.json(),{ip:'203.0.113.9'});
 // if the CloudFront hop were NOT inside trusted ranges the app would see that hop (the failure to detect)
 const wide=await hit({'x-probe-key':KEY,'x-forwarded-for':'203.0.113.9, 10.99.0.4'});
 assert.deepEqual(wide.json(),{ip:'10.99.0.4'});
 assert.doesNotMatch(JSON.stringify(ok.json()),/forwarded|probe/i);
});
test('probe key must be long random alphanumerics',()=>{
 assert.throws(()=>loadConfig({env:'test',secret:SECRET,dataDir:'/tmp/x',ipProbeKey:'short'}),/STAGING_IP_PROBE_KEY/);
});
