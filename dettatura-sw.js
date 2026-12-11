'use strict';
const ROOT=new URL('./',self.location.href);
const INDEX=new URL('index.html',ROOT).href;
const CACHE_PREFIX='dettatura:' + ROOT.href + ':';
const CACHE=CACHE_PREFIX+'4';
const ASSETS=['dettatura-app.js','dettatura.webmanifest','dettatura-192.png','dettatura-512.png'].map(p=>new URL(p,ROOT).href);
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(CACHE);
 await cache.addAll([INDEX,...ASSETS].map(p=>new Request(p,{cache:'reload'})));
 await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 await Promise.all((await caches.keys()).filter(name=>name.startsWith(CACHE_PREFIX)&&name!==CACHE).map(name=>caches.delete(name)));
 await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
 if(event.request.method!=='GET')return;
 const url=new URL(event.request.url);if(url.origin!==ROOT.origin)return;
 const key=url.origin+url.pathname;
 if(event.request.mode==='navigate'&&(key===ROOT.href||key===INDEX)){
  event.respondWith((async()=>{
   try{const response=await fetch(event.request);if(response.ok)try{await (await caches.open(CACHE)).put(INDEX,response.clone())}catch{}return response}
   catch{return await (await caches.open(CACHE)).match(INDEX)||Response.error()}
  })());
 }else if(ASSETS.includes(key)){
  event.respondWith(fetch(event.request).catch(async()=>await (await caches.open(CACHE)).match(key)||Response.error()));
 }
});
