// Run with PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/microsoft-edge
const assert=require('node:assert/strict');
const {chromium}=require('@playwright/test');
const {createServer}=require('./serve.cjs');
(async()=>{
 const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
 try{
  const page=await browser.newPage({viewport:{width:1400,height:900},reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/halo-fixture',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><body style="background:#334455"><main></main></body>'}));
  await page.goto(`http://127.0.0.1:${server.address().port}/halo-fixture`);
  await page.addStyleTag({content:'.m8-portrait{display:inline-block;position:relative;margin:30px}.m8-portrait-content{display:block;position:relative;transform-origin:0 0}.m8-portrait-layer{display:block;position:absolute;background-repeat:no-repeat}'});
  const report=await page.evaluate(async()=>{
   const base='/games/bangbang/html5/';
   const {M8UIAssets}=await import(base+'m8_assets.js');
   const {M82MenuAnimations,menuMovieSource}=await import(base+'m82_menu_animation.js');
   const {motionPolicy:policy}=await import(base+'motion_policy.js');
   const {nativeHudFrames,nativeHudFrameGeometry}=await import(base+'m7_robo_hud.js');
   const assets=new M8UIAssets();assets.presentation=await(await fetch(base+'m83_presentation_catalog.json')).json();assets.hud={portraits:{}};
   const check=(v,m)=>{if(!v)throw Error(m);};
   const wait=ms=>new Promise(r=>setTimeout(r,ms));const rows=[];
   const sample=host=>[...host.querySelectorAll('.m8-portrait-layer')].map(n=>n.dataset.nativeFrame).join(',');
   const hosts=[];
   for(const [id,halo]of Object.entries(assets.presentation.halos)){
    const host=assets.createPortrait(10111,{size:160,tank:{level:6,haloId:Number(id)},preferNative:false});
    document.querySelector('main').append(host);hosts.push(host);
    check(host.dataset.nativeHaloId===id,'custom selection '+id);
    for(const side of ['bottom','surface']){
     const sequence=halo[side],bytes=await(await fetch(sequence.asset.url)).arrayBuffer();
     const sha=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
     check(sha===sequence.asset.sha256,'hash '+id+side);
     const bitmap=await createImageBitmap(new Blob([bytes]));let pixels=0;
     for(const frame of nativeHudFrames(sequence,0,true)){
      const g=nativeHudFrameGeometry(frame,[0,0]);if(!g)continue;
      const canvas=document.createElement('canvas');canvas.width=g.width;canvas.height=g.height;
      const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,-g.backgroundX,-g.backgroundY,g.width,g.height,0,0,g.width,g.height);
      const rgba=ctx.getImageData(0,0,g.width,g.height).data;
      for(let i=3;i<rgba.length;i+=4)if(rgba[i]>32)pixels++;
     }
     bitmap.close();check(pixels>0,'static crop pixels '+id+side);rows.push({id,side,pixels});
    }
   }
   const stable=hosts.map(sample);await wait(1700);check(hosts.every((h,i)=>sample(h)===stable[i]),'all reduced halos stable');
   policy.setMode('full');await wait(180);const moving=hosts.map(sample);await wait(170);
   check(hosts.every((h,i)=>sample(h)!==moving[i]),'all full halos animate');policy.setMode('reduced');
   for(const options of [{clearEffect:true},{tank:{level:6,haloId:99999999}}]){
    const h=assets.createPortrait(10111,{tank:{level:6,haloId:5500002},...options});
    check(!h.dataset.nativeHaloId,'clear/missing custom must not receive master');h.dispose();
   }
   // Deterministic native player failures/capacity: exercise actual manager fallbacks,
   // without loading an external Ruffle runtime or fabricating a successful SWF.
   const menus=new M82MenuAnimations({maxNativeMovies:0});menus.observer?.disconnect();policy.setMode('full');
   const asset={animation:true,nativeMovie:true,url:assets.presentation.halos['7003002'].bottom.asset.url,
     stillUrl:assets.presentation.halos['7003002'].surface.asset.url,width:160,height:160};
   const h=menus.image(asset,'fallback');document.body.append(h);const item=menus.items.get(h);item.visible=true;
   let starts=0,stops=0;item.movie={failed:false,active:false,start(){starts++;},stop(){stops++;},dispose(){}};
   menus.refresh();check(starts===0&&h.dataset.animationMode==='webp-capacity-fallback','capacity fallback');
   item.movie.failed=true;menus.refresh();check(h.dataset.animationMode==='webp-fallback','failed native fallback');
   policy.setMode('reduced');check(h.dataset.animationMode==='still'&&item.image.getAttribute('src')===asset.stillUrl,'reduced uses still');
   check(menuMovieSource(asset,{reducedMotion:true}).url===asset.stillUrl,'pure source respects reduced');
   const catalog=await(await fetch(base+'m82_animation_catalog.json')).json();let missing=0;
   const scan=x=>{if(!x||typeof x!=='object')return;if(x.animation&&x.url&&!x.stillUrl)missing++;for(const v of Object.values(x))scan(v);};scan(catalog);
   check(missing===0,'shipped animated menu entries require still fallback');
   menus.dispose();for(const h of hosts)h.dispose();assets.dispose();
   return {haloCount:hosts.length,rows,clearEffect:true,missingCustom:true,capacityFallback:true,nativeFailureFallback:true,reducedStill:true,missingStill:missing,starts,stops};
  });
  assert.equal(report.haloCount,8);assert.deepEqual(errors,[]);
  await page.screenshot({path:'/tmp/bangbang-custom-halos.png'});
  console.log('Halo/fallback Edge regression OK',JSON.stringify(report));
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
