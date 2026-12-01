importScripts('/games/bangbang/html5/asset-cache.js');
const A=BangBangAssets, ORIGIN=location.origin;
const MANIFEST='/games/bangbang/html5/cache-manifest.json', ENTRY='/games/bangbang/html5/', BOOT=ENTRY+'index.html';
const manifests=new Map();
async function release(name) {
  if(!name)return null;
  if(!manifests.has(name)) {
    const response=await (await caches.open(A.META)).match(A.releaseKey(name,ORIGIN));
    if(!response)return null;
    manifests.set(name,await response.json());
  }
  return manifests.get(name);
}
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('message',event=>{
  if(event.data?.type!=='bb-pin-release')return;
  event.waitUntil((async()=>{
    const manifest=await release(event.data.release);
    if(!manifest){event.ports[0]?.postMessage({ok:false});return;}
    const meta=await caches.open(A.META);
    await meta.put(ORIGIN+'/__bangbang_client__/'+event.source.id,new Response(manifest.cache));
    event.ports[0]?.postMessage({ok:true});
  })());
});
self.addEventListener('fetch',event=>{
  const request=event.request,u=new URL(request.url),path=A.canonical(request.url,ORIGIN);
  if(request.method!=='GET'||!path||u.pathname===MANIFEST||request.headers.has('X-BangBang-Install'))return;
  event.respondWith((async()=>{
    const meta=await caches.open(A.META),store=await caches.open(A.STORE);
    if(request.mode==='navigate') {
      if(![ENTRY,BOOT,ENTRY.slice(0,-1)].includes(u.pathname))return fetch(request);
      try{return await fetch(request);}catch(error){
        const latest=await meta.match(ORIGIN+'/__bangbang_latest__');
        const manifest=await release(latest&&await latest.text());
        const row=manifest?.files?.[BOOT];
        const hit=row&&await store.match(A.key(row.sha256,ORIGIN));
        if(hit) {
          if(event.resultingClientId) await meta.put(ORIGIN+'/__bangbang_client__/'+event.resultingClientId,new Response(manifest.cache));
          return hit;
        }
        return await (await caches.open('bangbang-web-v42')).match(ORIGIN+BOOT)||Response.error();
      }
    }
    let binding=event.clientId&&await meta.match(ORIGIN+'/__bangbang_client__/'+event.clientId);
    const requested=u.searchParams.get('bbRelease');
    if(requested&&await release(requested)) {
      binding=new Response(requested);
      if(event.resultingClientId) await meta.put(ORIGIN+'/__bangbang_client__/'+event.resultingClientId,new Response(requested));
    }
    const manifest=await release(binding&&await binding.text());
    if(manifest) {
      const row=manifest.files[path];
      if(!row)return fetch(request);
      const hit=await store.match(A.key(row.sha256,ORIGIN));
      // A pinned release cannot silently accept different server bytes.
      return hit||Response.error();
    }
    // Legacy and pre-install clients must not see a different release's cache.
    const legacy=await caches.open('bangbang-web-v42');
    return await legacy.match(ORIGIN+path)||fetch(request);
  })());
});
