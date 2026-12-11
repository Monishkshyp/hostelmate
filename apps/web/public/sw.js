// Cache the public application shell only. Never cache /api, credentials or authenticated records.
const VERSION='hostelmate-shell-v2';
self.addEventListener('install',event=>{event.waitUntil(caches.open(VERSION).then(async cache=>{const response=await fetch('/',{cache:'reload'});if(!response.ok)throw new Error('Shell unavailable');const html=await response.text();await cache.put('/',new Response(html,{headers:response.headers}));const assets=[...html.matchAll(/(?:src|href)="(\/assets\/[^" ]+)"/g)].map(m=>m[1]);await cache.addAll([...new Set(assets),'/manifest.webmanifest','/icon-192.png','/icon-512.png']);}));});
self.addEventListener('activate',event=>{event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('hostelmate-shell-')&&k!==VERSION).map(k=>caches.delete(k)))));});
self.addEventListener('fetch',event=>{const u=new URL(event.request.url);if(event.request.method!=='GET'||u.origin!==self.location.origin||u.pathname.startsWith('/api/'))return;if(event.request.mode==='navigate'){event.respondWith(fetch(event.request).catch(()=>caches.match('/')));return;}if(u.pathname.startsWith('/assets/')||['/manifest.webmanifest','/icon-192.png','/icon-512.png'].includes(u.pathname))event.respondWith(caches.match(event.request).then(cached=>cached||fetch(event.request)));});

// Phone notifications. The payload is encrypted end to end; only short notice text is shown, never codes or PINs.
self.addEventListener('push',event=>{
 let d={};try{d=event.data?event.data.json():{};}catch{d={};}
 const title=typeof d.title==='string'&&d.title?d.title.slice(0,120):'Hostel Mate';
 event.waitUntil(self.registration.showNotification(title,{body:typeof d.body==='string'?d.body.slice(0,400):'',tag:typeof d.tag==='string'?d.tag:'hm',renotify:true,icon:'/icon-192.png',badge:'/icon-192.png',data:{url:'/'}}));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 event.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{
  const open=list.find(c=>new URL(c.url).origin===self.location.origin);
  return open?open.focus():self.clients.openWindow('/');
 }));
});
