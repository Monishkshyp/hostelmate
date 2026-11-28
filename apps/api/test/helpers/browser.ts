import {buildApp as buildRealApp} from '../../src/app.ts';
/** Ordinary API suites acquire real CSRF proofs. Boundary tests use buildRealApp directly. */
export async function buildApp(...args:Parameters<typeof buildRealApp>){
 const app=await buildRealApp(...args),inject=app.inject.bind(app),production=args[0].env==='production';
 app.inject=(async(options:any)=>{
  if(typeof options==='string')return inject(options);
  const headers={...(production?{host:'localhost','x-forwarded-proto':'https'}:{}),...options.headers};
  if(!['GET','HEAD','OPTIONS'].includes(String(options.method??'GET').toUpperCase())){
   const csrf=await inject({method:'GET',url:'/api/auth/csrf',headers:{cookie:headers.cookie??'',...(production?{host:'localhost','x-forwarded-proto':'https'}:{})}});
   const cookie=String(csrf.headers['set-cookie']??'').split(';')[0];
   headers.cookie=[headers.cookie,cookie].filter(Boolean).join('; ');headers['x-csrf-token']=csrf.json().token;
  }
  return inject({...options,headers});
 }) as any;
 return app;
}
