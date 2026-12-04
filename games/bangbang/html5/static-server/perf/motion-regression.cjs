// Run: PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/microsoft-edge node games/bangbang/html5/static-server/perf/motion-regression.cjs
const assert=require('node:assert/strict');
const {chromium}=require('@playwright/test');
const {createServer}=require('./serve.cjs');
(async()=>{
 const overrides=new Map([['/motion-test.html','<!doctype html><html><body style="background:#344455"><div id="fixture"></div></body></html>']]);
 const server=createServer({overrides});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
 try{
  const page=await browser.newPage({viewport:{width:1000,height:600},reducedMotion:'reduce'});
  // Test fixture HTML is served explicitly, no installer or personal profile.
  await page.route('**/motion-test.html',r=>r.fulfill({contentType:'text/html',body:overrides.get('/motion-test.html')}));
  await page.goto(`http://127.0.0.1:${server.address().port}/motion-test.html`);
  await page.evaluate(async()=>{
   const {M8UIAssets}=await import('/games/bangbang/html5/m8_assets.js');
   const {motionPolicy}=await import('/games/bangbang/html5/motion_policy.js');
   const assets=new M8UIAssets();
   assets.presentation=await(await fetch('/games/bangbang/html5/m83_presentation_catalog.json')).json();
   assets.hud={portraits:{}};
   for(const level of [5,6]) document.querySelector('#fixture').append(assets.createPortrait(10111,{tank:{tankLevel:level,haloId:0},preferNative:false}));
   window.testMotion={assets,policy:motionPolicy};
  });
  await page.addStyleTag({content:'.m8-portrait{position:relative;display:inline-block;margin:100px}.m8-portrait-content{position:relative;display:block;transform-origin:0 0}.m8-portrait-layer{position:absolute;display:block;background-repeat:no-repeat}'});
  const result=await page.evaluate(async()=>{
   const {assets,policy}=testMotion;
   const sleep=ms=>new Promise(r=>setTimeout(r,ms));
   const host=document.querySelector('[data-native-halo-id="7003002"]');
   if(!host)throw Error('master halo missing');
   const sample=()=>[...host.querySelectorAll('.m8-portrait-layer')].map(e=>e.dataset.nativeFrame).join(',');
   const reduced=[];for(let n=0;n<6;n++){reduced.push(sample());await sleep(180);}
   policy.setMode('full');
   const full=[];for(let n=0;n<8;n++){full.push(sample());await sleep(130);}
   policy.setMode('reduced');
   const frozen=[];for(let n=0;n<6;n++){frozen.push(sample());await sleep(180);}
   const halo=assets.presentation.halos['7003002'];const pixels=[];
   for(const layer of ['bottom','surface']){
    const a=halo[layer].asset,r=await fetch(a.url),bytes=await r.arrayBuffer();
    const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
    const image=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
    const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
    const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    let alpha=0;for(let i=3;i<data.length;i+=4)if(data[i]>32)alpha++;
    pixels.push({layer,hashOK:hash===a.sha256,alpha,width:image.width,height:image.height});image.close();
   }
   const report={reduced,full,frozen,pixels,halos:document.querySelectorAll('[data-native-halo-id]').length,raf:assets.raf};
   return report;
  });
  assert.equal(new Set(result.reduced).size,1);assert.ok(new Set(result.full).size>1);assert.equal(new Set(result.frozen).size,1);
  assert.equal(result.halos,1);assert.ok(result.pixels.every(p=>p.hashOK&&p.alpha>0));
  await page.screenshot({path:'/tmp/bangbang-motion-reduced.png'});
  const honors=await page.evaluate(async()=>{
    const {M86Postmatch}=await import('/games/bangbang/html5/m86_postmatch.js');
    const catalog=await(await fetch('/games/bangbang/html5/m86_postmatch_catalog.json')).json();
    const native=catalog.honors;
    if(!native)throw Error('native honors catalog missing');
    const node=()=>document.createElement('span');
    const picture=node(),word=node(),holder=node();holder.append(picture,word);
    const player={base:node(),nodes:{},start:100,settled:false};
    const medal={picture,word,start:100,index:0,settled:false};
    let sounds=0;
    const context={flow:{phase:'honors',phaseAt:performance.now(),model:{}},catalog,players:[player],medals:[medal],
      sound:()=>sounds++,animate:()=>{},raf:0};
    testMotion.policy.setMode('reduced');
    M86Postmatch.prototype.animate.call(context,performance.now());
    return {playerVisible:player.visible,playerSettled:player.settled,medalVisible:medal.visible,medalSettled:medal.settled,raf:context.raf,sounds};
  });
  assert.deepEqual(honors,{playerVisible:true,playerSettled:true,medalVisible:true,medalSettled:true,raf:0,sounds:0});
  const lifecycle=await page.evaluate(async()=>{
    const {M88TankLevelEffect}=await import('/games/bangbang/html5/m88_tank_level_fx.js');
    const {M86Postmatch,PostmatchFlow}=await import('/games/bangbang/html5/m86_postmatch.js');
    const {assets,policy}=testMotion,sleep=ms=>new Promise(r=>setTimeout(r,ms));
    const baseline=policy.listeners.size;
    let starts=0,finishes=0;
    const effect=new M88TankLevelEffect({tank:{tankLevel:6,haloId:0},externalId:10111,assets,
      onStart:()=>starts++,onFinish:()=>finishes++});
    document.body.append(effect.root);policy.setMode('full');await effect.start();
    if(effect.disposed)throw Error('Level effect failed to start');
    for(const mode of ['reduced','full','reduced','full']){policy.setMode(mode);await sleep(20);}
    effect.finish();effect.finish();effect.dispose();
    if(finishes!==1||starts!==1)throw Error('Level callbacks duplicated');
    if(policy.listeners.size!==baseline)throw Error('Level effect subscription leaked');
    let laterDraws=0;effect.draw=()=>laterDraws++;await sleep(100);
    if(laterDraws)throw Error('Level rAF survived dispose');

    // Real portrait owner: repeat create/remove, disable and visibility events.
    policy.setMode('full');
    for(let i=0;i<5;i++){
      const portrait=assets.createPortrait(10111,{tank:{tankLevel:6,haloId:0},preferNative:false});
      document.body.append(portrait);await sleep(30);portrait.dispose();portrait.remove();
    }
    assets.setEnabled(false);if(assets.raf)throw Error('Disabled portrait rAF');
    const originalHidden=Object.getOwnPropertyDescriptor(document,'hidden');
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    assets.setEnabled(true);document.dispatchEvent(new Event('visibilitychange'));
    if(assets.raf)throw Error('Hidden portrait rAF');
    if(originalHidden)Object.defineProperty(document,'hidden',originalHidden);else delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));await sleep(40);
    const resumed=Boolean(assets.raf);if(!resumed)throw Error('Portrait did not resume');

    const phases=[],returns=[];
    const model={soloPve:{won:true,awardAcknowledged:true},honors:[],result:{reward:{gold:7}}};
    const before=JSON.stringify(model);
    const flow=new PostmatchFlow({onPhase:p=>phases.push(p),onAutoReturn:()=>returns.push('return')});
    flow.open('lifecycle',model,{titleMs:30,evaluationMs:30,rewardsMs:30});
    for(const mode of ['reduced','full','reduced','full'])policy.setMode(mode);
    flow.open('lifecycle',model,{titleMs:30,evaluationMs:30,rewardsMs:30});
    await sleep(160);
    if(phases.filter(p=>p==='results').length!==1||returns.length!==1)throw Error('Postmatch timer duplicated');
    if(JSON.stringify(model)!==before)throw Error('Presentation changed rewards');
    const played=[],soundContext={flow:{key:'lifecycle',model:{}},sounds:new Set(),asset:key=>key,
      playSound:(asset,unused,options)=>played.push(options.eventKey)};
    for(let i=0;i<5;i++)for(const key of ['title','podium-0','medal-0'])M86Postmatch.prototype.sound.call(soundContext,'sound.'+key,key);
    if(played.length!==3)throw Error('Postmatch sound repeated');
    flow.reset();assets.dispose();
    if(assets.raf||assets.animations.size)throw Error('Portrait owner leaked');
    return {starts,finishes,laterDraws,resumed,phases,autoReturns:returns.length,soundEvents:played.length,rewardsUnchanged:true};
  });
  assert.equal(lifecycle.finishes,1);
  console.log('Motion lifecycle Edge regression OK',JSON.stringify(lifecycle));
  console.log('Motion Edge regression OK',JSON.stringify(result));
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
