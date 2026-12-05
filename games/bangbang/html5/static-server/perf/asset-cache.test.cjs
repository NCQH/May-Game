// Run: node games/bangbang/html5/static-server/perf/asset-cache.test.cjs
const assert=require('node:assert/strict');
const {chromium}=require('@playwright/test');
const {createServer}=require('./serve.cjs');
(async()=>{
 const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
 try {
  const page=await browser.newPage();const origin=`http://127.0.0.1:${server.address().port}`;
  await page.route('**/cache-test.html',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Cache test</title>'}));
  await page.goto(origin+'/cache-test.html');
  await page.addScriptTag({url:origin+'/games/bangbang/html5/asset-cache.js'});
  const result=await page.evaluate(async()=>{
   const A=BangBangAssets,origin=location.origin;
   const assert=(v,m)=>{if(!v)throw Error(m);};
   assert(A.concurrency({})===4,'fallback');
   assert(A.concurrency({deviceMemory:2,hardwareConcurrency:8})===2,'low RAM');
   assert(A.concurrency({deviceMemory:8,hardwareConcurrency:8,connection:{effectiveType:'4g'}})===12,'fast');
   assert(A.concurrency({deviceMemory:8,hardwareConcurrency:8})===8,'normal');
   const path='/games/bangbang/html5/test-a.txt',other='/games/bangbang/html5/test-b.txt';
   const row=async text=>({sha256:await A.digest(new TextEncoder().encode(text)),bytes:text.length});
   const old=await caches.open('bangbang-web-v42');await old.put(origin+path,new Response('aaa'));
   let calls=[];
   const fetchImpl=async url=>{calls.push(url);return new Response(url.includes('test-a')?'ccc':'bbb');};
   const a={cache:'bangbang-web-v43',files:{[path]:await row('aaa'),[other]:await row('bbb')}};
   await A.install(a,{origin,fetchImpl});assert(calls.length===1,'legacy reuse');
   calls=[];const b={cache:'bangbang-web-v44',files:{...a.files,[path]:await row('ccc')}};
   await A.install(b,{origin,fetchImpl});assert(calls.length===1&&calls[0].includes('test-a'),'one changed file');
   await A.install(b,{origin,fetchImpl:()=>{throw Error('offline');}});
   const bad={cache:'bangbang-web-v46',files:{[path]:await row('ddd')}};
   let failed=false;try{await A.install(bad,{origin,fetchImpl});}catch{failed=true;}
   assert(failed,'hash mismatch rejected');
   assert(!await(await caches.open(A.META)).match(A.releaseKey(bad.cache,origin)),'partial never complete');
   assert(await old.match(origin+path),'legacy retained');
   assert(A.canonical('/html5/test-a.txt?v=1',origin)===path,'alias');
   return {legacyReuse:true,changedOnly:true,offline:true,hashReject:true,fullGate:true,concurrency:true};
  });
  console.log('asset-cache regression OK',result);
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
