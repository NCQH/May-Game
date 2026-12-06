// Shared by the installer and classic service worker; no browser state at import.
(() => {
  const STORE = 'bangbang-assets-sha256-v1', META = 'bangbang-release-metadata-v1';
  const canonical = (input, origin) => {
    const u = new URL(input, origin);
    if (u.origin !== origin) return null;
    let path = u.pathname;
    if (path.startsWith('/html5/')) path = '/games/bangbang/html5/' + path.slice(7);
    if (path.startsWith('/rez/')) path = '/games/bangbang/rez/' + path.slice(5);
    return path.startsWith('/games/bangbang/') ? path : null;
  };
  const key = (hash, origin) => origin + '/__bangbang_asset__/' + hash;
  const releaseKey = (release, origin) => origin + '/__bangbang_release__/' + encodeURIComponent(release);
  function concurrency(nav = {}) {
    const memory = Number(nav.deviceMemory), cores = Number(nav.hardwareConcurrency), c = nav.connection || {};
    if (c.saveData || ['slow-2g','2g'].includes(c.effectiveType) || (memory > 0 && memory <= 2) || (cores > 0 && cores <= 2)) return 2;
    if (c.effectiveType === '3g' || (memory > 0 && memory <= 4) || (cores > 0 && cores <= 4)) return 4;
    if (memory >= 8 && cores >= 8 && c.effectiveType === '4g') return 12;
    return memory > 4 && cores > 4 ? 8 : 4;
  }
  async function digest(bytes) {
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(v => v.toString(16).padStart(2,'0')).join('');
  }
  function entries(manifest, origin) {
    if (!manifest.files || !/^bangbang-web-v\d+$/.test(manifest.cache)) throw new Error('Manifest thiếu hash tài nguyên.');
    return Object.entries(manifest.files).map(([path, row]) => {
      if (canonical(path, origin) !== path || !/^[a-f0-9]{64}$/.test(row.sha256)
        || !Number.isSafeInteger(row.bytes) || row.bytes < 0 || row.bytes > 25*1024*1024) throw new Error('Metadata tài nguyên không hợp lệ.');
      return {path,...row};
    });
  }
  async function plan(manifest, {origin}) {
    const files = entries(manifest, origin), cache = await caches.open(STORE);
    const present = new Set((await cache.keys()).map(request => request.url));
    const seen = new Set();
    let totalBytes = 0, missingBytes = 0, missing = 0, reused = 0;
    for (const row of files) {
      totalBytes += row.bytes;
      if (seen.has(row.sha256)) continue;
      seen.add(row.sha256);
      if (present.has(key(row.sha256, origin))) reused += 1;
      else { missing += 1; missingBytes += row.bytes; }
    }
    return { totalBytes, missingBytes, missing, reused, files: files.length, uniqueFiles: seen.size };
  }
  // Report-only GC plan: deletion stays an explicit maintenance action.
  async function prunableAssets(manifest, {origin, keep = []}) {
    const references = new Set();
    for (const source of [manifest, ...keep]) {
      if (!source) continue;
      for (const row of entries(source, origin)) references.add(row.sha256);
    }
    const cache = await caches.open(STORE), prefix = origin + '/__bangbang_asset__/';
    let prunable = 0;
    for (const request of await cache.keys()) {
      if (!request.url.startsWith(prefix)) continue;
      if (!references.has(request.url.slice(prefix.length))) prunable += 1;
    }
    return { prunable, kept: references.size };
  }
  async function install(manifest, {origin, nav = {}, fetchImpl = fetch, onProgress = () => {}}) {
    const files = entries(manifest, origin), cache = await caches.open(STORE), meta = await caches.open(META);
    const oldNames = (await caches.keys()).filter(name => /^bangbang-web-v\d+$/.test(name));
    const oldCaches = await Promise.all(oldNames.map(name => caches.open(name)));
    const stats = {phase:'download',done:0,total:files.length,reused:0,downloaded:0,verified:0,failed:0,bytes:0,workers:concurrency(nav)};
    // Hold at most one body per worker; CPU hashing is serialized separately.
    let hashTail = Promise.resolve();
    let transferred=0, previousBytes=0, previousTime=performance.now(), speed=0;
    const publish=()=>{
      const now=performance.now(), elapsed=now-previousTime;
      if(elapsed>=500) {
        speed=(transferred-previousBytes)*1000/elapsed;
        previousBytes=transferred;previousTime=now;
      }
      onProgress({...stats,transferred,bytesPerSecond:speed});
    };
    const timer=setInterval(publish,1000);
    const verify = (response, row, network=false) => {
      const task = hashTail.then(async () => {
        let bytes;
        if(network && response.body) {
          const reader=response.body.getReader(), chunks=[];let length=0;
          try {
            while(true) {
              const {done,value}=await reader.read();if(done)break;
              length+=value.byteLength;transferred+=value.byteLength;
              if(length>row.bytes)throw new Error('Kích thước không khớp: '+row.path);
              chunks.push(value);
            }
          } finally { reader.releaseLock(); }
          bytes=new Uint8Array(length);let offset=0;
          for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
        } else bytes = await response.arrayBuffer();
        if (bytes.byteLength !== row.bytes || await digest(bytes) !== row.sha256) throw new Error('Hash không khớp: ' + row.path);
        await cache.put(key(row.sha256,origin),new Response(bytes,{headers:response.headers,status:200}));
      });
      hashTail = task.catch(() => {}); return task;
    };
    let next=0;
    const failures=[];
    let fatal=null;
    try { await Promise.all(Array.from({length:stats.workers},async () => {
      while(next<files.length&&!fatal) {
        const row=files[next++], url=origin+row.path;
        try {
          if ((await cache.keys(key(row.sha256,origin))).length) {stats.reused++;stats.verified++;}
          else {
            let migrated=false;
            // Legacy bytes are untrusted until hashed; only one body is read at a time.
            for(const old of oldCaches) {
              const response=await old.match(url);
              if(!response) continue;
              try {await verify(response,row);migrated=true;stats.reused++;stats.verified++;break;} catch(error) {
                if(error.name==='QuotaExceededError') throw error;
              }
            }
            if(!migrated) {
              let error;
              for(let attempt=0;attempt<3;attempt++) {
                try {
                  const response=await fetchImpl(url+'?bbhash='+row.sha256,{cache:'default',headers:{'X-BangBang-Install':'1'},signal:AbortSignal.timeout(120000)});
                  if(!response.ok||response.status===206) throw new Error('HTTP '+response.status+': '+row.path);
                  await verify(response,row,true);error=null;stats.downloaded++;stats.verified++;stats.bytes+=row.bytes;break;
                } catch(e) {error=e;if(e.name==='QuotaExceededError') break;if(attempt<2)await new Promise(r=>setTimeout(r,300*(attempt+1)));}
              }
              if(error) throw error;
            }
          }
        } catch(error) {
          failures.push(error);stats.failed++;
          // Quota is fatal: stop scheduling new files instead of walking the rest.
          if(error.name==='QuotaExceededError') fatal=error;
        }
        stats.done++;if(stats.done%25===0||stats.done===stats.total)onProgress({...stats});
      }
    })); } finally { clearInterval(timer);publish(); }
    if(fatal) throw fatal;
    if(failures.length) throw failures[0];
    // Complete metadata is the publication point; never publish a partial manifest.
    stats.phase='publish';publish();
    await meta.put(releaseKey(manifest.cache,origin),new Response(JSON.stringify(manifest)));
    await meta.put(origin+'/__bangbang_latest__',new Response(manifest.cache));
    stats.phase='done';publish();
    return {cache,stats};
  }
  globalThis.BangBangAssets={STORE,META,canonical,key,releaseKey,concurrency,digest,entries,plan,prunableAssets,install};
})();
