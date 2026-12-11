// A focused repository hygiene check, not a replacement for a security audit or GitHub secret scanning.
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const files=execFileSync('git',['ls-files','-z','--cached','--others','--exclude-standard'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
const findings=[];
const tokenPatterns=[
 ['AWS access key',new RegExp('AK'+'IA[A-Z0-9]{16}')],
 ['GitHub token',new RegExp('gh'+'[pousr]_[A-Za-z0-9]{30,}')],
 ['GitHub fine-grained token',new RegExp('github_'+'pat_[A-Za-z0-9_]{30,}')],
 ['private key',new RegExp('-----BEGIN '+'(?:RSA |EC |OPENSSH )?PRIVATE KEY-----')],
 ['credential-bearing database URL',new RegExp('postgres(?:ql)?://[^\\s/]+:[^\\s/@]+@[^\\s/]+')],
];
for(const name of new Set(files)){
 const parts=name.split('/'),base=path.basename(name);
 if(parts.some(part=>['.local','node_modules','dist','backups','coverage'].includes(part))||base==='.env'||base.startsWith('.env.')&&base!=='.env.example'||/\.(?:pem|key|p12|pfx|tar\.gz|zip|hmbak)$/i.test(base))findings.push(`${name}: runtime, credential or generated file must not be tracked`);
 const full=path.join(root,name);if(!fs.existsSync(full)||!fs.statSync(full).isFile())continue;
 if(/\.(?:png|jpe?g|gif|ico|woff2?)$/i.test(name))continue;
 const text=fs.readFileSync(full,'utf8');
 for(const [description,pattern] of tokenPatterns){
  // The example file documents a placeholder URL, never a usable connection string.
  if(description==='credential-bearing database URL'&&name==='.env.example')continue;
  if(pattern.test(text))findings.push(`${name}: possible ${description}; inspect before committing`);
 }
}
const roster=JSON.parse(fs.readFileSync(path.join(root,'database/seeds/demo-roster.json'),'utf8'));
for(const group of ['students','security','mess','admin'])for(const record of roster[group])if(!record.email.endsWith('@example.com'))findings.push(`database/seeds/demo-roster.json: ${group} must contain fictional example.com accounts only`);
if(findings.length){console.error(findings.join('\n'));process.exit(1);}
console.log(`Repository hygiene passed (${new Set(files).size} source files checked). No runtime data or common credential patterns found.`);
