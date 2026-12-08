#!/usr/bin/env node
// Browser smoke: full asset install -> profiles -> PvE/PvP -> warm reload.
// Usage:
//   node games/bangbang/html5/static-server/perf/smoke.cjs
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require('@playwright/test');
const manifest = require('../../cache-manifest.json');
const { createServer } = require('./serve.cjs');

const bootOnly = process.argv.includes('--boot-only');
const timeout = Number(process.env.PERF_TIMEOUT || 300000);

function emptyStats() {
  return { requests: 0, bytes: 0, serviceWorker: 0, types: {}, large: {} };
}

(async () => {
  const overrides = new Map();
  const server = createServer({overrides});
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/games/bangbang/html5/?debug=1`;
  // An incognito context has a much smaller quota than a normal browser profile.
  const dataDir = mkdtempSync(join(tmpdir(), 'bangbang-smoke-'));
  const context = await chromium.launchPersistentContext(dataDir, {
    headless: true,
    args: ['--unlimited-storage'],
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);
  const errors = [];
  page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
  page.on('requestfailed',request=>{if(request.url().includes('worker')||request.url().includes('static-server'))console.error('WORKER REQUEST FAILED',request.url(),request.failure()?.errorText);});
  page.on('worker', worker => {
    worker.on('close', () => step('worker closed: '+worker.url()));
    worker.evaluate(() => {
      self.addEventListener('error', e => console.error('TEST WORKER ERROR',e.message,e.filename,e.lineno));
      self.addEventListener('unhandledrejection', e => console.error('TEST WORKER REJECTION',String(e.reason)));
    }).catch(error => errors.push('worker: '+error.message));
  });
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (/fonts\.(googleapis|gstatic)\.com|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|favicon\.ico/.test(text)) return;
    errors.push('console: ' + text);
  });

  const stats = { boot: emptyStats(), create: emptyStats(), pvp: emptyStats(), pve: emptyStats(), warm: emptyStats() };
  const requestPhase = new WeakMap();
  let phase = 'boot';
  page.on('request', (request) => {
    requestPhase.set(request, phase);
    const row = stats[phase];
    row.requests += 1;
    row.types[request.resourceType()] = (row.types[request.resourceType()] || 0) + 1;
  });
  page.on('response', (response) => {
    const row = stats[requestPhase.get(response.request()) || phase];
    if (!row) return;
    const length = Number(response.headers()['content-length'] || 0);
    if (Number.isFinite(length)) row.bytes += length;
    if (length >= 1048576) {
      const pathname = new URL(response.url()).pathname;
      const entry = row.large[pathname] || (row.large[pathname] = { count: 0, bytes: 0 });
      entry.count += 1; entry.bytes += length;
    }
    if (response.fromServiceWorker()) row.serviceWorker += 1;
  });

  const startedAt = Date.now();
  const step = (name) => console.error(`[${((Date.now() - startedAt) / 1000).toFixed(1)}s] ${name}`);
  const mark = (name) => { phase = name; step('phase ' + name); };
  const overlay = page.locator('#bb-create');
  const waitOverlay = () => overlay.waitFor({ state: 'visible' });
  const passInstallConsent = async () => {
    const start = page.locator('#bb-install-start');
    await Promise.race([
      start.waitFor({ state: 'visible', timeout: 60000 }).catch(() => {}),
      overlay.waitFor({ state: 'visible', timeout: 60000 }).catch(() => {}),
    ]);
    if (await start.isVisible().catch(() => false)) await start.click();
  };
  const createPlayer = async (name) => {
    await page.locator('#bb-player-new').click();
    await page.locator('#bb-create-name').fill(name);
    await page.locator('#bb-create-submit').click();
    await waitLobby().catch(async error => {
      console.error('CREATE DIAGNOSTICS',await page.evaluate(()=>({status:document.querySelector('#bb-create-status')?.textContent,
        player:document.querySelector('#bb-player-status')?.textContent,offline:window.__bbOffline?.profile,
        state:window.bbM8?.snapshot?.().phase,message:window.bbM8?.snapshot?.().message,workers:window.__bbWorker?.constructor?.name,
        screen:document.querySelector('.m8-shell')?.dataset?.screen,loaded:document.querySelector('.m8-shell')?.classList?.contains('loaded'),
        body:document.body.innerText.slice(0,2000),error:document.querySelector('.m8-boot-error')?.textContent||document.querySelector('#bb-boot-error')?.textContent})));;
      throw error;
    });
    assert.equal(await page.evaluate(() => window.__bbOffline.profile.name), name);
  };
  const waitLobby = async () => {
    await page.waitForFunction(
      () => window.bbM8?.snapshot?.().phase === 'ready' && window.bbM8.snapshot().play?.phase === 'lobby',
      null, { timeout: Math.min(timeout,60000) });
    await page.locator('[data-testid="m8-pvp"]').waitFor({ state: 'visible' });
    await page.waitForTimeout(500);
  };

  const readSave = (name) => page.evaluate(async (name) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const store = db.transaction('files').objectStore('files');
    function get(key) {
      return new Promise((resolve, reject) => {
        const request = store.get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    try {
      const [profile, bag] = await Promise.all([get('pve-profile'), get('pve-bag')]);
      return { clears: profile?.clears || 0, items: bag?.length || 0 };
    } finally { db.close(); }
  }, name);
  const checkFirstSave = async (clears = process.argv.includes('--pve-mechanics') ? 2 : 1) => {
    const save = await readSave('bangbang-offline');
    assert.equal(save.clears, clears);
    assert.ok(save.items > 0);
  };
  const report = { cold: {}, pvp: {}, pve: {}, warm: {}, errors, cache: {} };
  try {
    if (['--portal-maps','--hazard-maps','--maya-map'].some(flag => process.argv.includes(flag))) {
      // Test-only worker fixture: place the player at the authored entrance.
      // All teleport/collision/cooldown logic and output packets remain real.
      await page.route('**/static-server/worker.js', async route => {
        const response = await route.fetch();
        const source = await response.text();
        assert.ok(source.includes('self.onmessage = (event) => {'));
        await route.fulfill({ response, body: source.replace('self.onmessage = (event) => {',
          `self.onmessage = (event) => {
            if (event.data?.type === 'testMaya' && pvpBattle) {
              const e=pvpBattle.engine, q=e.maya, action=event.data.action;
              if(action==='setup') e.botsEnabled=false;
              if(action==='nest') {
                const nest=[...e.arena.actors.values()].find(a=>a.instance===46);
                for(let n=0;n<4;n++) sendBattle('GATE',joinFrames(nest.commitHp(nest.hp.mul(0),e.now).map(([id,payload])=>encodeFrame(id,payload))));
              }
              if(action==='chief') {
                const chief=[...e.arena.actors.values()].find(a=>a.info.chieftain&&a.camp!==q.hunter);
                if(!chief.alive) sendBattle('GATE',joinFrames(chief._respawn(e.now,chief.generation).map(([id,payload])=>encodeFrame(id,payload))));
                sendBattle('GATE',joinFrames(chief.commitHp(chief.hp.mul(0),e.now).map(([id,payload])=>encodeFrame(id,payload))));
              }
              self.postMessage({testMaya:{hunter:q.hunter,kills:q.kills,finished:q.finished,
                scores:{...e.pk.scores},spiders:q.spiders.filter(a=>a.activated).length}});return;
            }
            if (event.data?.type === 'testHazard' && pvpBattle) {
              const e = pvpBattle.engine, p = e.player;
              if (event.data.action === 'setup') {
                e.botsEnabled = false;
                for (const actor of e.arena.actors.values()) {
                  actor.motion = null;
                  if (!actor.info.npc_template) actor.position = [...e.mode.center()];
                }
              }
              if (event.data.action === 'outside') p.position = [108, 108];
              if (event.data.action === 'safe') p.position = [...e.mode.center()];
              if (event.data.action === 'vent' && e.mode.vents.length) p.position = [...e.mode.vents[0].pos];
              p.motion = null;
              const state = { mapId: e.mapId, now: e.now, collapseAt: e.pk.collapse_at,
                hp: p.hp.toNumber(), steps: e.mode.radiation.get(p.id) || 0,
                vents: e.mode.vents.map(v => ({active:v.active,pos:v.pos,burst:v.burst,end:v.end})),
                buffs: [10300061,10300062,10301021,10301022].filter(id => p.hasBuff(id,e.now)) };
              self.postMessage({ testHazard: state }); return;
            }
            if (event.data?.type === 'testPortalEnter' && pvpBattle) {
              const engine = pvpBattle.engine, player = engine.player;
              const portal = [...engine.portals.values()].find(p => p.destinations.length && p.state === 1);
              player.position = [...portal.position]; player.motion = null; player.motion_kind = 0;
              player.portalExitId = null; player.ready = null; player.channel = null;
              return;
            }` ) });
      });
    }
    if (process.argv.includes('--pve-mechanics')) {
      // A distinct test-only path bypasses the pinned production asset cache.
      // Keep the directory unchanged so the worker's relative imports stay real.
      await page.addInitScript(() => {
        const NativeWorker=window.Worker;
        window.Worker=class extends NativeWorker {
          constructor(input,options) {
            const url=new URL(input,location.href);
            if(url.pathname.endsWith('/static-server/worker.js'))
              url.pathname=url.pathname.replace(/worker\.js$/,'test-worker.js');
            super(url.href,options);
            this.addEventListener('error',event=>console.error('FIXTURE WORKER ERROR',url.href,event.message,event.filename,event.lineno));
          }
        };
      });
      {
        const {readFileSync}=require('node:fs');
        const sw=readFileSync(require('node:path').join(__dirname,'../../../../../sw.js'),'utf8');
        const marker="  const request=event.request,u=new URL(request.url),path=A.canonical(request.url,ORIGIN);";
        assert.ok(sw.includes(marker),'test SW hook matches current worker');
        overrides.set('/sw.js',sw.replace(marker,marker+`\n  if(u.pathname.endsWith('/static-server/test-worker.js')) {
          event.respondWith((async()=>{const cache=await caches.open('bb-test-fixture');
            const name=u.searchParams.get('bbRelease');
            if(event.resultingClientId&&await release(name)) await(await caches.open(A.META)).put(
              ORIGIN+'/__bangbang_client__/'+event.resultingClientId,new Response(name));
            try{const response=await fetch(request);await cache.put(request,response.clone());return response;}
            catch(error){return await cache.match(request)||Response.error();}})());return;
        }`));
        const source=readFileSync(require('node:path').join(__dirname,'../worker.js'),'utf8');
        const instrumented=source.replace("setProgressProfile(await idbGet('pve-profile'),", "setProgressProfile({clears:1,last_run:'',pending:0,best_grade:0,pending_v3:0,hard_maps:{},receipts:{},...((await idbGet('pve-profile'))||{}),clears:Math.max(1,Number((await idbGet('pve-profile'))?.clears)||0),maps:Object.fromEntries(Object.keys(NAMES).map(id=>[id,{clears:1,best_grade:3}]))},")
          .replace('self.onmessage = (event) => {', `self.onmessage = (event) => {
          if(event.data?.type==='deepPve' && pve) {
            const e=pve.engine,c=e.objectives,a=event.data.action;
            const pose=pos=>{e.player.position=[...pos];e.player.motion=null;};
            const emit=packets=>{if(packets.length)sendBattle('GATE',joinFrames(packets.map(([id,body])=>encodeFrame(id,body))));};
            if(a==='setup') {
              for(const npc of e.npcs.values()) npc.blocked=()=>true;
              e.player.damageImmune=()=>true;
            }
            if(a?.startsWith('skill:')) {
              const skill=Number(a.split(':')[1]);
              const sourceSkill=skill===10001091?1000120:skill;
              const rec=e.map.spawns.find(r=>(skill!==1000055||r.point===16)&&r.templates.some(t=>e._profile(t)?.skill===sourceSkill));
              if(!rec) throw new Error('Missing skill fixture '+skill);
              const template=rec.templates.find(t=>e._profile(t)?.skill===sourceSkill);
              const existing=[...e.npcs.values()].find(n=>n.template===template&&n.info.point===rec.point&&n.alive);
              if(!existing) emit(e._spawnPoint(rec.point,template,e.now));
              const npc=existing||[...e.npcs.values()].filter(n=>n.template===template).at(-1);
              npc.blocked=()=>false;
              e.arena.pending=e.arena.pending.filter(p=>p.callback.__owner!==npc);
              emit(npc.removeBuff(10001091,e.now));
              npc.testSkill=skill;
              let fixture=null;
              for(let x=108;x<e.map.width-108&&!fixture;x+=96) for(let y=108;y<e.map.height-108;y+=96) {
                if(e.arena.geometry.canWalkTo([x,y])&&e.arena.geometry.canWalkTo([x+72,y])
                  &&e.arena.geometry.wallContact([x,y],[x+72,y])===null){fixture=[x,y];break;}
              }
              if(!fixture)throw new Error('No clear skill fixture');
              if([1000055,1000134].includes(skill)) {
                npc.info.pve_rule=rec.index;
                const direction=({517:[0,-1],518:[0,1],519:[-1,0],520:[1,0],3160113:[0,-1],3160115:[-1,0],3160116:[1,0]})[template];
                fixture=[...rec.position];e.testTransportBefore=fixture.map((v,i)=>v+direction[i]*144);
                pose(e.testTransportBefore);
              } else {
                npc.position=[...fixture];npc.motion=null;npc.x=fixture[0];npc.y=fixture[1];
                pose([fixture[0]+72,fixture[1]]);
              }
              e.player.damageImmune=()=>false;
              const original=npc.damage.bind(npc);npc.testHits=0;
              npc.damage=(...args)=>{npc.testHits++;return original(...args);};e.testNpc=npc;
              if(skill===10001091){emit(npc._buff(skill,e.now,null,{duration:-1}));npc._queue(e.now+500,'pve_plague',npc.generation);}
              else if(![1000055,1000134].includes(skill)) emit(npc.fireProjectile({dest:e.player.positionAt(e.now),targetId:e.player.id},e.now));
              if(skill===10001091) npc.fireProjectile=()=>[];
            }
            if(a==='skillRead') {self.postMessage({deepPve:{hp:e.player.hp.toNumber(),hits:e.testNpc?.testHits||0,
              position:e.player.positionAt(e.now),before:e.testTransportBefore,
              plague:e.testNpc?.hasBuff(10001091,e.now),
              pending:e.arena.pending.filter(p=>p.callback.__owner===e.testNpc).map(p=>p.args[0])}});return;}
            if(a==='barriers') {
              const switches=e.map.spawns.filter(r=>r.templates.includes(e.map.id===406?1416:416));
              for(const rec of switches){pose(rec.position);emit(c.hooks.tick(e,e.now));}
              self.postMessage({deepPve:{opened:c.state.openDoors,barriers:e.map.barriers.map(b=>({point:b.point,
                stale:e.arena.geometry._walkObjects.some(r=>String(r)===String(b.rect))}))}});return;
            }
            if(a==='gate204') {
              const z=e.map.zones.find(z=>z.fields[0]===9);pose([z.fields[1]+36,z.fields[2]+36]);
              emit(c.hooks.tick(e,e.now));
              self.postMessage({deepPve:{gates:[91,92].map(id=>{
                const g=e.arena.geometry.data.npcs.find(n=>n.instance===id);
                return {id,x:g.x,y:g.y,walk:e.arena.geometry.canWalkTo([g.x,g.y]),
                  cross:e.arena.geometry.canWalkStep([g.x,g.y+72],[g.x,g.y-72])};
              })}});return;
            }
            if(a==='bomb') pose([708,1356]);
            if(a==='away') pose(e.map.spawnPoints[1][0]);
            if(a==='boss') {
              const template=e.map.id===31202?3120209:3160211;
              const rec=e.map.spawns.find(r=>r.templates.includes(template));
              emit(e._spawnPoint(rec.point,template,e.now));
              const boss=[...e.npcs.values()].find(n=>n.template===template&&n.alive);
              emit(boss.commitHp(boss.hp.mul(0),e.now));
            }
            if(a==='capture') {const v=e.arena.actors.get(c.state.localForklift.vehicle);if(v)pose(v.positionAt(e.now));}
            if(a==='goal') pose([2700,939]);
            if(a==='exit') pose([2906,836]);
            if(a?.startsWith('fort:')) pose([500,Number(a.split(':')[1])]);
            const f=c.state.localForklift;
            self.postMessage({deepPve:{map:e.map.id,now:e.now,won:c.state.won,
              forklift:f?{phase:f.phase,vehicle:f.vehicle}:null,
              choices:c.state.localFortifications?.choices||{},
              removed:[...c.state.objectKills],hazards:c.state.hazards.map(h=>({source:h.source,active:h.active,done:h.done}))}});return;
          }`);
        overrides.set('/games/bangbang/html5/static-server/test-worker.js',instrumented.replace("  } else if (data.type === 'create') {",
          `  } else if (data.type === 'create') {
            const maps={}; for(const id of [201,204,205,203,206,211,212,213,401,402,403,404,405,406,301,302,303,701,702,703,304,305,306,501,502,503,504,505,506,601,602,603,30101,30102,30103,31201,31202,31203,31301,31302,31303,31401,31402,31403,31501,31502,31503,31601,31602]) maps[id]={clears:1,best_grade:3};
            setProgressProfile({clears:1,last_run:'',pending:0,best_grade:0,pending_v3:0,second_pet_earned:false,second_pet_pending:false,maps,hard_maps:{},receipts:{}});`));
      }
    }
    if(process.argv.includes('--motion-garage')) {
      await page.emulateMedia({reducedMotion:'reduce'});
      const {readFileSync}=require('node:fs'),path=require('node:path');
      const source=readFileSync(path.join(__dirname,'../worker.js'),'utf8');
      const seeded=source.replace('  setPrimary(primaryTank); // Derive battle state only after saved progression is applied.',
        `  for(const tank of garageTanks) patchTank(tank,{level:6,haloId:0});
          if(${process.argv.includes('--motion-levelup')}) {
            const tank=garageTanks.find(t=>t.tankId===10000056);
            const ranks=Object.values(garageCatalog.strengthening).filter(r=>r.tankId===tank.tankId&&r.tankLevel===5);
            patchTank(tank,{level:5,strength:Math.max(...ranks.map(r=>r.strengthenLevel)),haloId:0});
            for(const cost of garageCatalog.levels[tank.tankId+':5'].advanceCosts) addInventoryItem(2,cost.itemId,cost.count);
          }
          setPrimary(primaryTank);`);
      assert.notEqual(seeded,source,'level fixture hook');
      let fixture=seeded;
      if(process.argv.includes('--motion-full-cycle')) {
        fixture=fixture.replace('self.onmessage = (event) => {',`self.onmessage = (event) => {
          if(event.data?.type==='testPvpFinish'&&pvpBattle){
            const engine=pvpBattle.engine;engine.pk.scores[1]=25;
            const packets=engine._finish(true,engine.now);
            sendBattle('GATE',joinFrames(packets.map(([id,body])=>encodeFrame(id,body))));return;
          }`);
      }
      overrides.set('/games/bangbang/html5/static-server/motion-worker.js',fixture);
      const sw=readFileSync(path.join(__dirname,'../../../../../sw.js'),'utf8');
      const marker="  const request=event.request,u=new URL(request.url),path=A.canonical(request.url,ORIGIN);";
      overrides.set('/sw.js',sw.replace(marker,marker+`\n  if(u.pathname.endsWith('/static-server/motion-worker.js')) {
        event.respondWith((async()=>{const c=await caches.open('bb-motion-fixture');
          const name=u.searchParams.get('bbRelease');
          if(event.resultingClientId&&await release(name))await(await caches.open(A.META)).put(ORIGIN+'/__bangbang_client__/'+event.resultingClientId,new Response(name));
          try{const r=await fetch(request);await c.put(request,r.clone());return r;}catch(e){return await c.match(request)||Response.error();}})());return;
      }`));
      await page.addInitScript(()=>{
        const Original=window.Worker;
        window.Worker=class extends Original{constructor(input,options){const u=new URL(input,location.href);
          if(u.pathname.endsWith('/static-server/worker.js'))u.pathname=u.pathname.replace(/worker\.js$/,'motion-worker.js');super(u.href,options);}};
      });
    }
    if(process.argv.includes('--economy-flows')) {
      const {readFileSync}=require('node:fs'),path=require('node:path');
      const source=readFileSync(path.join(__dirname,'../worker.js'),'utf8');
      let seeded=source.replace('  await seedInventory(seeded);',`  await seedInventory(seeded);
        if(!seeded['economy-e2e']) {
          seeded['economy-e2e']=true;
          addInventoryItem(3,3000148,10);addInventoryItem(3,3700002,100);
          addInventoryItem(5,4100000,1);addInventoryItem(5,4100100,1);
          for(const row of inventoryState.get(5).rows)if([4100000,4100100].includes(row.templateId))patchItem(row,{level:1,exp:0});
          addInventoryItem(2,2003017,1);addInventoryItem(2,2009302,1);
          // Seed an eligible random egg, not its outcome; production RNG remains unchanged.
          for(const container of inventoryState.values())container.rows=container.rows.filter(row=>row.templateId!==4440001);
          addInventoryItem(2,2005001,1);
          await idbSet('inventory',inventoryState);
        }`);
      if(process.argv.includes('--motion-full-cycle')) {
        seeded=seeded.replace('self.onmessage = (event) => {',`self.onmessage = (event) => {
          if(event.data?.type==='testPvpFinish'&&pvpBattle){
            const engine=pvpBattle.engine;engine.pk.scores[1]=25;
            const packets=engine._finish(true,engine.now);
            sendBattle('GATE',joinFrames(packets.map(([id,body])=>encodeFrame(id,body))));return;
          }`);
      }
      assert.notEqual(source,seeded,'economy seed hook');
      let fixture=seeded;
      if(process.argv.includes('--random-main')) {
        const hook='  selectShop,';
        assert.ok(fixture.includes(hook),'production shop RNG adapter hook');
        fixture=fixture.replace(hook,`  selectShop(plan) {
          // Test-only RNG boundary: zero selects the 10% main pool and its first reward.
          const original=crypto.getRandomValues;
          crypto.getRandomValues=values=>{values.fill(0);return values;};
          try { return selectShop(plan); } finally { crypto.getRandomValues=original; }
        },`);
      }
      overrides.set('/games/bangbang/html5/static-server/economy-worker.js',fixture);
      const sw=readFileSync(path.join(__dirname,'../../../../../sw.js'),'utf8');
      const marker="  const request=event.request,u=new URL(request.url),path=A.canonical(request.url,ORIGIN);";
      overrides.set('/sw.js',sw.replace(marker,marker+`\n  if(u.pathname.endsWith('/static-server/economy-worker.js')) {
        event.respondWith((async()=>{const c=await caches.open('bb-economy-fixture');const name=u.searchParams.get('bbRelease');
          if(event.resultingClientId&&await release(name))await(await caches.open(A.META)).put(ORIGIN+'/__bangbang_client__/'+event.resultingClientId,new Response(name));
          try{const r=await fetch(request);await c.put(request,r.clone());return r;}catch(e){return await c.match(request)||Response.error();}})());return;
      }`));
      await page.addInitScript(()=>{const Original=window.Worker;window.Worker=class extends Original{
        constructor(input,options){const u=new URL(input,location.href);if(u.pathname.endsWith('/static-server/worker.js'))u.pathname=u.pathname.replace(/worker\.js$/,'economy-worker.js');super(u.href,options);}
      };});
    }
    // Fail one real file once; the installer must retry it automatically.
    let failedOnce = false;
    const asset = '**/games/bangbang/html5/icon-512.png*';
    await page.route(asset, async (route) => {
      if (failedOnce || !route.request().headers()['x-bangbang-install']) return route.continue();
      failedOnce = true;
      await route.fulfill({ status: 503, body: 'test interruption' });
    });
    mark('boot');
    const navStart = Date.now();
    step('goto');
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await passInstallConsent();
    step('wait for complete asset install');
    await waitOverlay();
    assert.equal(failedOnce, true);
    assert.equal(await page.locator('#bb-loading-retry').isHidden(), true);
    assert.equal(await page.locator('#bb-loading-error').textContent(), '');
    assert.equal(await page.locator('#bb-loading-bar').getAttribute('aria-valuenow'), '100');
    const expected = new Set([...manifest.assets, ...manifest.essential].map((url) => url.split('?')[0]));
    const missing = await page.evaluate(async files => {
      const A=window.BangBangAssets, cache=await caches.open(A.STORE), missing=[];
      for (const [path,row] of Object.entries(files)) {
        if (!(await cache.keys(A.key(row.sha256,location.origin))).length) missing.push(path);
      }
      return missing;
    }, manifest.files);
    assert.deepEqual(missing, []);
    report.installComplete = true;
    report.cold.bootMs = Date.now() - navStart;
    report.cold.stats = stats.boot;
    step('overlay visible');

    if (bootOnly) {
      throw Object.assign(new Error('boot-only'), { done: true });
    }

    mark('create'); // create/lobby share this phase bucket; the request counts stay useful.
    const createStart = Date.now();
    await createPlayer('Perf Smoke');
    step('lobby ready');
    report.cold.lobbyMs = Date.now() - createStart;
    report.cold.createStats = stats.create;

    if(process.argv.includes('--economy-shop')) {
      await page.setViewportSize({width:1600,height:900});
      const catalog=require('../economy-catalog.json');
      const balances=await page.evaluate(()=>{const c=window.bbM8.snapshot().meta.character.currency;return [c.cash,c.golden,c.silver];});
      const offer=catalog.shop.offers.find(o=>o.tab===1&&o.grantKind==='item'&&!o.autoUse&&!catalog.shop.boxes[o.itemId]
        &&o.payments.some(p=>p.price>0&&p.price<=Number(balances[p.coinType-1])));
      assert.ok(offer,'recommended item affordable with actual test wallet');
      const payment=offer.payments.find(p=>p.price>0&&p.price<=Number(balances[p.coinType-1]));
      const before=balances[payment.coinType-1];
      await page.getByTestId('m8-nav-shop').click({force:true});
      await page.getByTestId('shop-type-normal:1').click({force:true,timeout:10000});
      const buy=page.getByTestId('normal-shop-buy-'+offer.goodsId);
      await buy.waitFor({state:'visible',timeout:30000});await buy.click({force:true});
      if(await page.getByTestId('normal-shop-payment').count())await page.getByTestId('normal-shop-payment').selectOption(payment.key);
      await page.getByTestId('normal-shop-preview').click({timeout:10000});
      await page.getByTestId('normal-shop-confirm').waitFor({state:'visible',timeout:15000});
      await page.screenshot({path:join(tmpdir(),'bangbang-shop-preview.png')});
      await page.getByTestId('normal-shop-confirm').click({timeout:10000});
      await page.waitForFunction(()=>window.bbM8.snapshot().normalShop?.last?.operation_id,null,{timeout:15000});
      await page.screenshot({path:join(tmpdir(),'bangbang-shop-committed.png')});
      const after=await page.evaluate(coin=>{const c=window.bbM8.snapshot().meta.character.currency;return [c.cash,c.golden,c.silver][coin-1];},payment.coinType);
      assert.equal(after,before-payment.price,'purchase debits selected native currency exactly once');
      report.shopPurchase={goodsId:offer.goodsId,coinType:payment.coinType,before,after,committed:true};
      await page.getByTestId('normal-shop-cancel').click({timeout:10000});
      await page.getByRole('button',{name:'Đóng',exact:true}).click({timeout:10000});await waitLobby();
    }
    if(process.argv.includes('--economy-flows')) {
      await page.setViewportSize({width:1600,height:900});
      const money=()=>page.evaluate(()=>window.bbM8.snapshot().meta.character.currency);
      const inventory=type=>page.evaluate(type=>window.bbM8.snapshot().meta.containers[String(type)]?.items||[],type);
      await page.getByTestId('m8-nav-inventory').click({force:true});
      await page.getByTestId('bag-type-3').click({force:true});
      await page.getByTestId('bag-item-3000148').first().click({force:true});
      const cash=(await money()).cash;
      await page.getByTestId('inventory-sell').click({timeout:10000});
      await page.getByTestId('economy-quantity').fill('2');
      await page.getByTestId('economy-preview').click({timeout:10000});
      await page.getByTestId('economy-confirm').click({timeout:15000});
      await page.waitForFunction(before=>window.bbM8.snapshot().meta.character.currency.cash===before+2,cash,{timeout:15000});
      await page.getByTestId('economy-cancel').click();
      report.economySale={before:cash,after:(await money()).cash};
      await page.getByTestId('bag-type-2').click({force:true});
      const golden=(await money()).golden;
      await page.getByTestId('bag-item-2003017').first().click({force:true});
      await page.getByTestId('inventory-open-box').click({timeout:15000});
      await page.getByTestId('normal-shop-preview').click({timeout:10000});
      await page.getByTestId('normal-shop-confirm').click({timeout:15000});
      await page.waitForFunction(before=>window.bbM8.snapshot().meta.character.currency.golden===before+10000,golden,{timeout:15000});
      await page.getByTestId('normal-shop-cancel').click();
      report.economyFixedBox={before:golden,after:(await money()).golden};
      // Close the previous item's detail popover before selecting another slot.
      await page.getByTestId('inventory-detail-close').click({timeout:10000});
      // Permanent main prize already owned: random box must be retained, never rerolled.
      await page.getByTestId('bag-item-2009302').first().click({timeout:10000});
      await page.getByTestId('inventory-open-box').click({timeout:10000}).catch(async error=>{
        console.error('RANDOM BOX UI',JSON.stringify(await page.evaluate(()=>({
          text:document.querySelector('.m8-account-detail')?.textContent,
          notices:[...document.querySelectorAll('[role="status"]')].map(n=>n.textContent),
          boxes:window.bbM8.snapshot().meta.containers['2']?.items.map(r=>({id:r.templateId,count:r.count,uuid:r.uuid}))
        }))));throw error;
      });
      await page.getByTestId('normal-shop-preview').click({timeout:10000});
      await page.waitForFunction(()=>document.querySelector('[data-testid="normal-shop-dialog"]')?.textContent.includes('sở hữu'),null,{timeout:15000});
      assert.equal(await page.getByTestId('normal-shop-confirm').count(),0,'owned prize blocks confirm');
      await page.getByTestId('normal-shop-cancel').click();
      assert.ok((await inventory(2)).some(r=>r.templateId===2009302&&r.count>0),'rejected random box preserved');
      report.economyRandomBox={ownedRejected:true,preserved:true};
      await page.getByTestId('inventory-detail-close').click({timeout:10000});
      const beforeRandom=await page.evaluate(()=>structuredClone(window.bbM8.snapshot().meta.containers));
      const previousOperation=await page.evaluate(()=>window.bbM8.snapshot().normalShop?.last?.operation_id);
      await page.getByTestId('bag-item-2005001').first().click({timeout:10000});
      await page.getByTestId('inventory-open-box').click({timeout:10000});
      await page.getByTestId('normal-shop-preview').click({timeout:10000});
      await page.getByTestId('normal-shop-confirm').waitFor({state:'visible',timeout:15000});
      assert.deepEqual(await page.evaluate(()=>window.bbM8.snapshot().meta.containers),beforeRandom,'preview is read-only');
      await page.screenshot({path:join(tmpdir(),'bangbang-random-preview.png')});
      await page.getByTestId('normal-shop-confirm').click({timeout:10000});
      await page.waitForFunction(previous=>{
        const receipt=window.bbM8.snapshot().normalShop?.last;
        return receipt?.operation_id&&receipt.operation_id!==previous&&receipt.quote?.item_id===2005001;
      },previousOperation,{timeout:15000});
      const receipt=await page.evaluate(()=>window.bbM8.snapshot().normalShop.last);
      assert.ok(['main','material'].includes(receipt.outcome),'production selector returns a catalog outcome');
      if(process.argv.includes('--random-main'))assert.equal(receipt.outcome,'main','injected RNG selects the 10% main reward branch');
      const box=require('../economy-catalog.json').shop.boxes[2005001];
      const rewards=receipt.outcome==='main'?box.main_rewards:box.material_rewards;
      assert.equal(receipt.rewards.length,1);
      const reward=receipt.rewards[0];
      assert.ok(rewards.some(r=>r.kind===reward.kind&&r.id===reward.id&&r.quantity===reward.quantity),'receipt reward belongs to selected pool');
      const afterRandom=await page.evaluate(()=>window.bbM8.snapshot().meta.containers);
      const count=(containers,id)=>Object.values(containers).flatMap(c=>c.items||[]).filter(r=>r.templateId===id).reduce((n,r)=>n+r.count,0);
      assert.equal(count(afterRandom,2005001),count(beforeRandom,2005001)-1,'consume exactly one random box');
      assert.equal(count(afterRandom,reward.id),count(beforeRandom,reward.id)+reward.quantity,'grant exactly the receipt reward');
      await page.screenshot({path:join(tmpdir(),'bangbang-random-committed.png')});
      report.economyRandomSuccess={outcome:receipt.outcome,rewards:receipt.rewards,operationId:receipt.operation_id};
      await page.getByTestId('normal-shop-cancel').click({timeout:10000});
      await page.getByRole('button',{name:'Đóng',exact:true}).click({timeout:10000});await waitLobby();
      await page.getByTestId('m81314-nav-companions').click({force:true});
      const helper=(await inventory(5)).find(r=>r.templateId===4100000);
      assert.ok(helper,'seeded feed helper exists');
      await page.getByTestId('companion-item-'+helper.uuid).click({force:true,timeout:15000});
      await page.getByTestId('companion-tab-feed').click({force:true});
      await page.getByTestId('companion-feed').click({timeout:10000});
      if(await page.getByTestId('companion-feed-confirm').count())await page.getByTestId('companion-feed-confirm').click();
      await page.waitForFunction(uuid=>window.bbM8.snapshot().meta.containers['5'].items.some(r=>r.uuid===uuid&&r.level===2),helper.uuid,{timeout:15000});
      report.economyFeed={uuid:helper.uuid,previous:1,current:2};
      await page.getByTestId('companion-tab-strength').click({force:true,timeout:10000});
      const cashBeforeSplit=(await money()).cash;
      await page.getByTestId('companion-split').click({timeout:10000});
      await page.getByTestId('economy-preview').click({timeout:10000});
      await page.getByTestId('economy-confirm').click({timeout:15000});
      await page.waitForFunction(before=>window.bbM8.snapshot().meta.character.currency.cash===before+10,cashBeforeSplit,{timeout:15000});
      await page.getByTestId('economy-cancel').click();
      assert.ok(!(await inventory(5)).some(r=>r.uuid===helper.uuid),'dismantled helper removed');
      report.economyDismantle={before:cashBeforeSplit,after:(await money()).cash};
      await page.getByRole('button',{name:/^Đóng trợ thủ$|^Đóng$/}).click({timeout:10000});await waitLobby();
    }
    const selectedTank = () => page.evaluate(() => window.bbM8.snapshot().meta.tanks.find(tank => tank.selected)?.tankId);
    const waitRoom = (mapId) => page.waitForFunction(id => {
      const { play } = window.bbM8.snapshot();
      return play.phase === 'room' && play.room.mapId === id && !play.busy;
    }, mapId, { timeout: 10000 });
    const initialTank = await selectedTank();
    await page.getByTestId('m8-switch-tank').click({ force: true });
    const choice = page.getByTestId(/^garage-tank-\d+$/);
    await choice.first().waitFor();
    assert.ok(await page.locator('.m8-garage-cell.m8-garage-locked').count() > 0, 'locked tanks stay listed');
    // v52 fresh profiles own only the starting tank; locked cells are visible but
    // cannot become primary. Fall back to the owned starting tank.
    const ownedTanks = await page.evaluate(() => window.bbM8.snapshot().meta.tanks.map(tank => tank.tankId));
    const newTank = ownedTanks.find(id => id !== initialTank) || initialTank;
    assert.ok(newTank);
    await page.getByTestId(`garage-tank-${newTank}`).click({ force: true });
    if(process.argv.includes('--motion-garage')) {
      await page.setViewportSize({width:1600,height:900});
      const haloSelector='.m8-portrait[data-native-halo-id="7003002"]';
      const sample=()=>page.evaluate(selector=>{
        const host=[...document.querySelectorAll(selector)].filter(e=>e.getClientRects().length)
          .sort((a,b)=>b.getBoundingClientRect().width-a.getBoundingClientRect().width)[0];
        return host?[...host.querySelectorAll('.m83-halo-bottom .m8-portrait-layer,.m83-halo-surface .m8-portrait-layer')]
          .map(e=>e.dataset.nativeFrame).join(','):'';
      },haloSelector);
      const waitHalo=async()=>{
        await page.locator(haloSelector).first().waitFor({state:'visible',timeout:10000});
        await page.waitForFunction(selector=>[...document.querySelectorAll(selector)].some(host=>host.getClientRects().length
          &&host.querySelectorAll('.m83-halo-bottom .m8-portrait-layer,.m83-halo-surface .m8-portrait-layer').length>=2),haloSelector,{timeout:10000});
        await page.waitForTimeout(300);
      };
      await page.locator('.m8-portrait[data-native-halo-id="7003002"]').first().waitFor({state:'visible'});
      const frozen=[];for(let n=0;n<5;n++){frozen.push(await sample());await page.waitForTimeout(250);}
      assert.equal(new Set(frozen).size,1,'System+reduce freezes garage halo');
      await page.screenshot({path:join(tmpdir(),'bangbang-garage-system-reduced.png')});
      await page.getByTestId('m83-garage-close').click({force:true});await waitLobby();
      await page.getByTestId('m8-settings').click({force:true});
      await page.getByRole('button',{name:'Đồ họa',exact:true}).click();
      await page.getByTestId('m8-motion-mode').selectOption('full');
      assert.equal(await page.evaluate(()=>localStorage.getItem('bb-motion-mode-v1')),'full');
      await page.screenshot({path:join(tmpdir(),'bangbang-motion-settings.png')});
      await page.getByTestId('m81-settings-close').click({force:true});
      await page.getByTestId('m8-switch-tank').click({force:true});
      await waitHalo();
      const moving=[];for(let n=0;n<8;n++){moving.push(await sample());await page.waitForTimeout(150);}
      assert.ok(new Set(moving).size>1,'Full+OSreduce advances garage halo');
      await page.screenshot({path:join(tmpdir(),'bangbang-garage-full.png')});
      await page.getByTestId('m83-garage-close').click({force:true});await waitLobby();
      await page.getByTestId('m8-settings').click({force:true});
      await page.getByRole('button',{name:'Đồ họa',exact:true}).click();
      await page.getByTestId('m8-motion-mode').selectOption('reduced');
      await page.getByTestId('m81-settings-close').click({force:true});
      await page.getByTestId('m8-switch-tank').click({force:true});
      await waitHalo();
      const reduced=[];for(let n=0;n<5;n++){reduced.push(await sample());await page.waitForTimeout(250);}
      assert.ok(reduced.every(Boolean),'reduced halo samples must be present');
      assert.equal(new Set(reduced).size,1,'explicit Reduced freezes garage halo: '+JSON.stringify(reduced));
      report.motionGarage={systemReducedStable:true,fullOverridesOS:true,fullPersisted:true,reducedStable:true};
      if(process.argv.includes('--motion-levelup')) {
        const target=page.getByTestId('garage-tank-10000056');
        for(let attempt=0;attempt<12&&!await target.count();attempt++) {
          const next=page.getByTestId('garage-page-next');
          if(!await next.isVisible())break;
          await next.click({timeout:5000});
        }
        assert.equal(await target.count(),1,'upgrade tank must be found through garage pages');
        await target.click({force:true,timeout:10000});
        await page.getByTestId('garage-upgrade-open').click({force:true});
        if(process.argv.includes('--motion-full-cycle')) await page.evaluate(async()=>{
          const {motionPolicy}=await import('./motion_policy.js');motionPolicy.setMode('full');
        });
        if(process.argv.includes('--motion-full-cycle')) await page.evaluate(async()=>{
          const {motionPolicy}=await import('./motion_policy.js');
          window.__levelMotionResult=new Promise((resolve,reject)=>{
            const timer=setTimeout(()=>{observer.disconnect();reject(Error('Level-up sampling timeout'));},15000);
            let sampling=false;
            const observer=new MutationObserver(()=>{
              const root=document.querySelector('[data-testid="garage-level-effect"]');
              if(sampling||root?.dataset.state!=='playing')return;sampling=true;observer.disconnect();
              (async()=>{
                const read=()=>{if(!root.isConnected)throw Error('Level effect ended while sampling');return root.dataset.sourceFrame;};
                const sleep=ms=>new Promise(r=>setTimeout(r,ms));
                const frames=[];for(let i=0;i<3;i++){frames.push(read());await sleep(55);}
                motionPolicy.setMode('reduced');const staticFrames=[];
                for(let i=0;i<3;i++){staticFrames.push(read());await sleep(35);}
                motionPolicy.setMode('full');return {frames,staticFrames};
              })().then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});
            });observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-state']});
          });
          window.__levelMotionResult.catch(()=>{});
        });
        await page.getByTestId('garage-upgrade-confirm').click({timeout:15000});
        const effect=page.getByTestId('garage-level-effect');
        if(!process.argv.includes('--motion-full-cycle')) {
          await effect.waitFor({state:'visible',timeout:15000});
          await page.waitForFunction(()=>document.querySelector('[data-testid="garage-level-effect"]')?.dataset.state==='playing',null,{timeout:15000});
        }
        const measured=process.argv.includes('--motion-full-cycle')?await page.evaluate(()=>window.__levelMotionResult):await page.evaluate(async full=>{
          const {motionPolicy}=await import('./motion_policy.js');
          const root=document.querySelector('[data-testid="garage-level-effect"]');
          const sleep=ms=>new Promise(r=>setTimeout(r,ms));
          const read=()=>{if(!root?.isConnected)throw Error('Level effect ended before sampling');return root.dataset.sourceFrame;};
          const frames=[];for(let i=0;i<3;i++){frames.push(read());await sleep(55);}
          const staticFrames=[];
          if(full){motionPolicy.setMode('reduced');for(let i=0;i<3;i++){staticFrames.push(read());await sleep(35);}motionPolicy.setMode('full');}
          return {frames,staticFrames};
        },process.argv.includes('--motion-full-cycle'));
        const {frames,staticFrames}=measured;
        if(process.argv.includes('--motion-full-cycle')) {
          assert.ok(new Set(frames).size>1,'Full level-up advances under OS reduce');
          assert.equal(new Set(staticFrames).size,1,'mode change freezes active level-up');
          report.motionGarage.levelUpModeSwitch=true;
        } else assert.equal(new Set(frames).size,1,'Reduced level-up is static');
        await page.screenshot({path:join(tmpdir(),'bangbang-levelup-reduced.png')});
        await effect.waitFor({state:'detached',timeout:15000});
        assert.equal(await page.evaluate(()=>window.bbM8.snapshot().meta.tanks.find(t=>t.tankId===10000056).level),6);
        report.motionGarage[process.argv.includes('--motion-full-cycle')?'levelUpFull':'levelUpReduced']={frames,acknowledgedLevel:6};
        await page.evaluate(async()=>{(await import('./motion_policy.js')).motionPolicy.setMode('reduced');});
        if(await page.getByTestId('garage-upgrade-close').count()) await page.getByTestId('garage-upgrade-close').click({timeout:5000});
      }
      if(process.argv.includes('--motion-levelup')) await page.getByTestId('garage-page-0').click({timeout:5000});
      await page.getByTestId(`garage-tank-${newTank}`).click({force:true,timeout:10000});
    }
    if (await page.getByTestId('garage-primary').count()) await page.getByTestId('garage-primary').click({ force: true });
    await page.waitForFunction(id => window.bbM8.snapshot().meta.tanks.filter(tank => tank.selected).map(tank => tank.tankId).join() === String(id), newTank, { timeout: 10000 });
    await page.getByTestId('m83-garage-close').click({ force: true });
    await waitLobby();

    // PvE waiting room -> start -> battle scene (core path).
    mark('pve');
    const pveStart = Date.now();
    step('open PvE page');
    await page.locator('[data-testid="m81314-nav-pve"]').click({ force: true });
    if(process.argv.includes('--pve-mechanics')) await page.getByTestId('pve-chapter-1').click({force:true,timeout:15000});
    await page.locator('[data-testid="pve-map-201"]').waitFor({ state: 'visible',timeout:15000 });
    step('enter PvE room');
    await page.locator('[data-testid="pve-map-201"]').click({ force: true });
    await page.locator('[data-testid="pve-room-start"]').waitFor({ state: 'visible' });
    step('start PvE');
    await page.locator('[data-testid="pve-room-start"]').click({ force: true });
    step('wait PvE scene');
    await page.waitForFunction(
      () => window.bbM8?.snapshot?.().play?.phase === 'scene', null, { timeout });
    assert.equal(await page.evaluate(() => window.bbM8.snapshot().play.scene.self.tankId), newTank);
    step('PvE scene ready');
    report.pve.supported = await page.evaluate(
      () => Boolean(window.bbM8?.snapshot?.().play?.render?.supported));
    if (!report.pve.supported) throw new Error('PvE scene assets are unsupported');
    await page.screenshot({ path: join(tmpdir(), 'bangbang-local-pve.png') });
    report.pve.screenshot = join(tmpdir(), 'bangbang-local-pve.png');
    report.pve.ok = true;
    report.pve.sceneMs = Date.now() - pveStart;
    report.pve.stats = stats.pve;
    await page.evaluate(() => window.__bbWorker.postMessage({ type: 'debugWin' }));
    await page.waitForFunction(async () => {
      const request = indexedDB.open('bangbang-offline');
      const db = await new Promise((resolve) => { request.onsuccess = () => resolve(request.result); });
      const bag = db.transaction('files').objectStore('files').get('pve-bag');
      const result = await new Promise((resolve) => { bag.onsuccess = () => resolve(bag.result); });
      db.close();
      return result?.length > 0;
    });
    await checkFirstSave();

    await page.getByTestId('postmatch-return-lobby').waitFor({ state: 'visible', timeout: 30000 });
    await page.getByTestId('postmatch-return-lobby').click({ force: true });
    // PvE returns to the stage map, not directly to the lobby.
    await page.getByTestId('pve-close').click({ force: true });
    await waitLobby();
    await page.getByTestId('m81314-nav-pve').click({ force: true });
    if (process.argv.includes('--pve-mechanics')) await page.getByTestId('pve-chapter-1').click({force:true});
    await page.getByTestId('pve-map-201').click({ force: true });
    await waitRoom(201);
    await page.getByTestId('pve-room-choose-map').click({ force: true });
    await page.getByTestId('pve-map-204').click({ force: true });
    await waitRoom(204);
    await page.getByTestId('pve-room-start').click({ force: true });
    await page.waitForFunction(() => window.bbM8?.snapshot?.().play?.phase === 'scene', null, { timeout });
    await page.waitForTimeout(10000);
    assert.equal(await page.evaluate(() => window.bbM8.snapshot().play.render.supported), true);
    await page.waitForFunction(() => Object.values(window.bbM8.snapshot().play.combat?.objects || {})
      .some(actor => (actor.objectId >>> 26) === 5), null, { timeout: 30000 });
    await page.screenshot({ path: join(tmpdir(), 'bangbang-local-pve204.png') });
    report.pve.chapter1Scene = true;
    await page.evaluate(() => window.__bbWorker.postMessage({ type: 'debugWin' }));
    await page.getByTestId('postmatch-return-lobby').waitFor({ state: 'visible', timeout: 30000 });
    await page.getByTestId('postmatch-return-lobby').click({ force: true });
    await page.getByTestId('pve-close').click({ force: true });
    await waitLobby();

    report.cache = { entries: expected.size };
    assert.ok(await page.evaluate(() => navigator.serviceWorker.controller));

    mark('warm');
    const warmStart = Date.now();
    step('warm reload');
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitOverlay();
    step('warm overlay visible offline');
    await page.getByRole('button', { name: 'Perf Smoke', exact: true }).waitFor();
    await createPlayer('Second Player');
    const secondId = await page.evaluate(() => window.__bbOffline.profile.id);
    assert.match(secondId, /^player-/);
    assert.equal(await selectedTank(), initialTank);
    assert.deepEqual(await readSave(`bangbang-offline:${secondId}`), { clears: 0, items: 0 });
    await page.getByTestId('m8-logout').click({ force: true });
    await waitOverlay();
    await page.getByRole('button', { name: 'Perf Smoke', exact: true }).click();
    await waitLobby();
    assert.equal(await page.evaluate(() => window.__bbOffline.profile.id), 'legacy');
    assert.equal(await selectedTank(), newTank);
    await checkFirstSave();
    if(process.argv.includes('--motion-garage')) {
      await page.getByTestId('m8-settings').click({force:true});
      await page.getByRole('button',{name:'Đồ họa',exact:true}).click();
      assert.equal(await page.getByTestId('m8-motion-mode').inputValue(),'reduced','motion mode survives offline reload');
      await page.getByTestId('m81-settings-close').click({force:true});report.motionGarage.reloadPersisted=true;
    }
    report.warm.bootMs = Date.now() - warmStart;
    report.warm.stats = stats.warm;

    if (['--objective-maps', '--native-maps', '--portal-maps', '--hazard-maps', '--element-maps', '--maya-map', '--terrain-maps'].some(flag => process.argv.includes(flag))) {
      await page.setViewportSize({ width: 1600, height: 900 });
      report.objectiveMaps = [];
      const maps = process.argv.includes('--terrain-maps') ? [
        [1,'pk_maya',[2102]], [30,'death_mine',[]], [34,'pk_polar',[]],
        [35,'pk_fortress',[2100,2101]], [40,'death_city',[]],
      ] : process.argv.includes('--maya-map') ? [[1,'pk_maya',[2102]]] : process.argv.includes('--element-maps') ? [
        [21, 'pk_lightning', [1701,1702,1703,1704]],
        [170, 'occupy_quicksand', [3260216]],
      ] : process.argv.includes('--hazard-maps') ? [
        [30, 'death_mine', []], [40, 'death_city', []],
      ] : process.argv.includes('--portal-maps') ? [
        [35, 'pk_fortress', []], [40, 'death_city', []],
      ] : process.argv.includes('--native-maps') ? [
        [1, 'pk_maya', [2102]], [17, 'pk_fastfood', [2401, 2402]],
        [19, 'pk_robo', [2100, 2101]], [35, 'pk_fortress', [2100, 2101]],
        [50, 'base_town', [2431, 2432]],
      ] : [
        [18, 'pk_totem', [2107, 2108]],
        [20, 'pk_cow', [2301, 2302]],
        [36, 'pk_mine', [2303, 2304, 2305]],
      ];
      for (const [mapId, mode, templates] of maps) {
        step(`browser map ${mapId}`);
        await page.getByTestId('m8-pvp').click({ force: true });
        await page.getByTestId('m81-open-create-room').click({ force: true });
        await page.getByTestId('m89-pk-map').selectOption(mode);
        await page.getByTestId('m8-create-room').click({ force: true });
        await waitRoom(mapId);
        await page.getByTestId('m8-start').click({ force: true });
        await page.getByTestId('m8-confirm').waitFor({ state: 'visible' });
        await page.getByTestId('m8-select-10000044').click({ force: true });
        await page.waitForFunction(() => !window.bbM8.snapshot().play.busy);
        await page.getByTestId('m8-confirm').click();
        await page.waitForFunction(() => window.bbM8.snapshot().play.phase === 'scene', null, { timeout: 60000 });
        await page.waitForFunction(ids => {
          const objects = Object.values(window.bbM8.snapshot().play.combat?.objects || {});
          return ids.every(id => objects.some(object => object.templateId === id));
        }, templates, { timeout: 30000 });
        if (process.argv.includes('--hazard-maps')) {
          const probe = action => page.evaluate(action => new Promise(resolve => {
            const worker = window.__bbWorker;
            const listener = event => {
              if (!event.data.testHazard) return;
              worker.removeEventListener('message', listener); resolve(event.data.testHazard);
            };
            worker.addEventListener('message', listener);
            worker.postMessage({type:'testHazard', action});
          }), action);
          await probe('setup');
          if (mapId === 40) {
            let state;
            for (let attempt = 0; attempt < 160; attempt++) {
              state = await probe('read');
              if (state.vents.some(v => !v.active && v.burst > state.now)) break;
              await page.waitForTimeout(250);
            }
            assert.ok(state.vents.some(v => !v.active), 'native city vent telegraph appears');
            const before = await probe('vent');
            await page.waitForTimeout(3000);
            const after = await probe('safe');
            assert.ok(after.hp < before.hp, `real vent eruption damages player: ${JSON.stringify({before,after})}`);
            await page.waitForTimeout(Math.max(0, after.collapseAt - after.now + 1500));
          } else await page.waitForTimeout(63000);
          const before = await probe('outside');
          await page.waitForTimeout(2200);
          const outside = await probe('safe');
          assert.ok(outside.hp < before.hp, 'outside collapse zone deals damage');
          await page.waitForTimeout(250);
          const safe = await probe('read');
          assert.ok(safe.buffs.includes(mapId === 40 ? 10301021 : 10300061));
          if (mapId === 40) assert.equal(safe.steps, 0);
          report.hazards = [...(report.hazards || []), { mapId, before, outside, safe }];
        } else await page.waitForTimeout(8000);
        if (process.argv.includes('--maya-map')) {
          const probe = action => page.evaluate(action => new Promise(resolve => {
            const worker=window.__bbWorker, listener=event=>{
              if(!event.data.testMaya)return;
              worker.removeEventListener('message',listener); resolve(event.data.testMaya);
            };
            worker.addEventListener('message',listener); worker.postMessage({type:'testMaya',action});
          }),action);
          await probe('setup');
          const nest=await probe('nest'); assert.equal(nest.spiders,2);
          await page.waitForFunction(()=>Object.values(window.bbM8.snapshot().play.combat.objects)
            .some(o=>o.templateId===2104));
          await probe('chief'); const quest=await probe('chief');
          assert.equal(quest.finished,true); assert.equal(quest.kills,2);
          assert.equal(quest.scores[quest.hunter],5);
          report.maya=quest;
        }
        if (process.argv.includes('--portal-maps')) {
          await page.evaluate(() => window.__bbWorker.postMessage({ type: 'testPortalEnter' }));
          await page.waitForFunction(() => Object.values(window.bbM8.snapshot().play.combat?.portals || {})
            .some(portal => portal.state === 2), null, { timeout: 10000 });
        }
        await page.keyboard.press('ArrowRight');
        const screenshot = join(tmpdir(), `bangbang-map-${mapId}.png`);
        await page.screenshot({ path: screenshot });
        report.objectiveMaps.push({ mapId, templates, screenshot });
        await page.locator('.m7-settings').click({ force: true });
        await page.getByRole('button', { name: 'Khác', exact: true }).click();
        await page.getByTestId('m85-settings-leave').click({ force: true });
        await waitLobby();
      }
    }

    if (process.argv.includes('--pve-mechanics')) {
      await page.setViewportSize({width:1600,height:900});
      report.pveMechanics=[];
      const pveCases=process.argv.includes('--gate204')?[[204,1],[402,2],[403,2],[406,3]]:process.argv.includes('--skill-pve')?[[211,2,1000017],[31403,8,1000120],[31403,8,10001091],[501,5,1000055],[31601,9,1000134]]:[[211,2],[31202,7],[31403,8],[31602,9]];
      for(const [id,chapter,testSkill] of pveCases) {
        step(`PvE mechanics map ${id}`);
        await page.getByTestId('m81314-nav-pve').click({force:true});
        await page.getByTestId(`pve-chapter-${chapter}`).click({force:true});
        await page.getByTestId(`pve-map-${id}`).click({force:true,timeout:15000});
        await waitRoom(id).catch(async error=>{
          console.error('ROOM DIAGNOSTICS',JSON.stringify(await page.evaluate(()=>({play:window.bbM8.snapshot().play,
            status:document.querySelector('[data-testid="pve-status"]')?.textContent,
            notice:document.querySelector('[data-testid="pve-panel"]')?.textContent?.slice(-2000)}))));throw error;
        });
        await page.getByTestId('pve-room-start').click({force:true,timeout:15000});
        await page.waitForFunction(()=>window.bbM8.snapshot().play.phase==='scene',null,{timeout:60000});
        await page.waitForTimeout(3500);
        const probe=action=>{step(`map ${id}: probe ${action}`);return page.evaluate(action=>new Promise((resolve,reject)=>{
          const w=window.__bbWorker;
          if(!w){reject(new Error('Missing test worker: '+action));return;}
          const cleanup=()=>{clearTimeout(timer);w.removeEventListener('message',listen);w.removeEventListener('error',fail);};
          const listen=event=>{if(!event.data.deepPve)return;cleanup();resolve(event.data.deepPve);};
          const fail=event=>{cleanup();reject(new Error('Worker error during '+action+': '+event.message));};
          const timer=setTimeout(()=>{cleanup();reject(new Error('deepPve probe timeout (10s): '+action));},10000);
          w.addEventListener('message',listen);w.addEventListener('error',fail);
          w.postMessage({type:'deepPve',action});
        }),action);};
        if(process.argv.includes('--gate204') && id!==204) {
          await probe('setup');const state=await probe('barriers');
          assert.ok(state.barriers.every(b=>state.opened.includes(b.point)&&!b.stale),'all switch barriers removed');
          report.barrierChecks=[...(report.barrierChecks||[]),{id,...state}];
        }
        if(process.argv.includes('--gate204') && id===204) {
          await probe('setup');const state=await probe('gate204');
          assert.ok(state.gates.every(g=>g.walk&&g.cross),'server lowered gates allow crossing');
          await page.waitForFunction(()=>[91,92].every(id=>{
            const object=window.bbM8.snapshot().play.combat?.objects?.[String((3<<26)|id)];
            return !object||object.removed||object.dead;
          }),null,{timeout:10000});
          step('map204: client crossing check');
          report.gate204=state;
        }
        const deep=process.argv.includes('--deep-pve');
        if(testSkill) {
          await probe('setup');await probe('skill:'+testSkill);
          await page.waitForTimeout(5000);
          const result=await probe('skillRead');
          if([1000055,1000134].includes(testSkill)) assert.notDeepEqual(result.position,result.before,'transport moved target');
          else assert.ok(result.hits>0,'delayed skill reached damage pipeline');
          if(testSkill===1000120){assert.equal(result.plague,false);assert.ok(!result.pending.includes('pve_plague'));}
          if(testSkill===10001091)assert.equal(result.plague,true);
          report.skillPve=[...(report.skillPve||[]),{id,skill:testSkill,...result}];
        }
        if(deep) {
          await probe('setup');
          if(id===211) {
            await probe('bomb');await page.waitForTimeout(300);
            const armed=await probe('away');assert.ok(armed.hazards.some(h=>h.source===4&&h.active&&!h.done));
            await page.waitForTimeout(5200);
            const state=await probe('read');
            for(const brick of [349,350,352,353])assert.ok(state.removed.includes(brick));
            report.deepBomb=state;
          } else if(id===31202) {
            await probe('boss');await page.waitForTimeout(500);
            await probe('capture');await page.waitForTimeout(1300);
            const captured=await probe('read');assert.ok(['driving','clearing'].includes(captured.forklift.phase));
            await probe('goal');await page.waitForTimeout(1900);
            const cleared=await probe('read');assert.equal(cleared.forklift.phase,'exit');
            for(const gate of [29950,29951,29952,29953,29954])assert.ok(cleared.removed.includes(gate));
            report.deepForklift=cleared;await probe('exit');
          } else if(id===31403) {
            for(const y of [1665,1230,735]){await probe('fort:'+y);await page.waitForTimeout(1400);}
            const state=await probe('read');assert.equal(Object.keys(state.choices).length,3);report.deepFort=state;
          } else if(id===31602) await probe('boss');
        } else await page.waitForTimeout(6500);
        assert.equal(await page.evaluate(()=>window.bbM8.snapshot().play.render.supported),true);
        const screenshot=join(tmpdir(),`bangbang-pve-${id}.png`);
        await page.screenshot({path:screenshot}); report.pveMechanics.push({id,screenshot});
        if(deep && [211,31403].includes(id)) {
          await page.locator('.m7-settings').click({force:true});
          await page.getByRole('button',{name:'Khác',exact:true}).click();
          await page.getByTestId('m85-settings-leave').click({force:true});await waitLobby();continue;
        }
        if(!deep) await page.evaluate(()=>window.__bbWorker.postMessage({type:'debugWin'}));
        await page.getByTestId('postmatch-return-lobby').waitFor({state:'visible',timeout:30000});
        await page.getByTestId('postmatch-return-lobby').click({force:true});
        await page.getByTestId('pve-close').click({force:true}); await waitLobby();
      }
    }

    // Optional PvP room pass on the warm cache; failure must not hide the PvE result.
    try {
      if(process.argv.includes('--skip-optional-pvp')) throw Object.assign(new Error('optional PvP skipped'),{skip:true});
      mark('pvp');
      const pvpStart = Date.now();
      step('open PvP hall offline');
      await page.locator('[data-testid="m8-pvp"]').click({ force: true, timeout: 30000 });
      await page.locator('[data-testid="m81-open-create-room"]').waitFor({ state: 'visible', timeout: 30000 });
      step('join PvP room');
      if(process.argv.includes('--random-pvp')) {
        await page.setViewportSize({width:1600,height:900});
        await page.getByTestId('m81-open-create-room').click({timeout:10000});
        await page.getByTestId('m89-pk-map').selectOption('pk_random');
        await page.getByTestId('m8-allies').selectOption('2');
        await page.getByTestId('m8-enemies').selectOption('3');
        const botLevel=page.getByTestId('m8-bot-level');
        assert.equal(await botLevel.isDisabled(),true,'bot level is fixed to the primary tank');
        const primaryLevel=await page.evaluate(()=>window.bbM8.snapshot().meta.tanks.find(tank=>tank.selected)?.level);
        assert.equal(Number(await botLevel.inputValue()),primaryLevel);
        await page.screenshot({path:join(tmpdir(),'bangbang-random-pvp-setup.png')});
        await page.getByTestId('m8-create-room').click({timeout:10000});
      } else await page.getByTestId('m82-quick-join').click({ force: true, timeout: 10000 });
      await page.waitForFunction(
        () => window.bbM8?.snapshot?.().play?.phase === 'room'
          && window.bbM8.snapshot().play.room?.roomType !== 4, null, { timeout: 30000 });
      await page.locator('[data-testid="m81-room-close"]').waitFor({ state: 'visible', timeout: 30000 });
      step('PvP room ready');
      report.pvp.roomMs = Date.now() - pvpStart;
      if(process.argv.includes('--random-pvp')) {
        const room=await page.evaluate(()=>window.bbM8.snapshot().play.room);
        assert.ok([19,1,4,17,18,20,21,34,35,36].includes(room.mapId));
        const bots=room.characters.filter(c=>c.accountId!==30000797);
        assert.equal(bots.length,5);
        assert.equal(bots.filter(b=>b.camp===1).length,2);
        assert.equal(bots.filter(b=>b.camp===2).length,3);
        assert.equal(new Set(bots.map(b=>b.tankId)).size,5);
        const catalog=require('../../m8_garage_catalog.json');
        const primaryLevel=await page.evaluate(()=>window.bbM8.snapshot().meta.tanks.find(tank=>tank.selected)?.level);
        for(const bot of bots) {
          const tank=Object.values(catalog.tanks).find(t=>t.tankId===bot.tankId);
          assert.equal(bot.name,tank.nativeName||tank.name);
          assert.equal(bot.tankLevel,primaryLevel);
          assert.ok(await page.getByText(bot.name,{exact:true}).count(),'native name rendered in room');
        }
        report.randomPvp={mapId:room.mapId,bots};
        await page.screenshot({path:join(tmpdir(),'bangbang-random-pvp-room.png')});
      }

      step('PvP: start match');
      if (await page.locator('[data-testid="m8-ready"]').isVisible().catch(() => false)) {
        await page.locator('[data-testid="m8-ready"]').click({ force: true });
      }
      await page.locator('[data-testid="m8-start"]').waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForFunction(() => !document.querySelector('[data-testid="m8-start"]')?.disabled,
        null, { timeout: 10000 });
      await page.locator('[data-testid="m8-start"]').click({ force: true });
      await page.locator('[data-testid="m8-confirm"]').waitFor({ state: 'visible', timeout: 30000 });
      const visibleTank=page.getByTestId(/^m8-select-\d+$/).first();
      await visibleTank.waitFor({state:'visible',timeout:10000});
      const pvpTank=Number((await visibleTank.getAttribute('data-testid')).split('-').pop());
      await visibleTank.click({force:true,timeout:10000});
      await page.waitForFunction(tank=>{
        const play=window.bbM8.snapshot().play;
        return !play.busy&&play.selection?.selectedTankId===tank;
      },pvpTank,{timeout:10000});
      await page.locator('[data-testid="m8-confirm"]').click({timeout:10000});
      await page.waitForFunction(
        () => window.bbM8?.snapshot?.().play?.phase === 'scene', null, { timeout:60000 }).catch(async error => {
          console.error('PVP DIAGNOSTICS', await page.evaluate(() => ({
            play: window.bbM8.snapshot().play, room: window.bbM8.snapshot().play.room,
            message: window.bbM8.snapshot().message, body: document.body.innerText.slice(0,600) })));
          throw error;
        });
      await page.waitForTimeout(1500);
      if(report.randomPvp) {
        const characters=await page.evaluate(()=>window.bbM8.snapshot().play.scene.characters);
        for(const bot of report.randomPvp.bots) {
          const actual=characters.find(c=>c.accountId===bot.accountId);
          assert.equal(actual?.tankId,bot.tankId);
          assert.equal(actual?.name,bot.name);
        }
        report.randomPvp.sceneRosterMatched=true;
      }
      report.pvp.supported = await page.evaluate(
        () => Boolean(window.bbM8?.snapshot?.().play?.render?.supported));
      if (!report.pvp.supported) throw new Error('PvP scene assets are unsupported: '+await page.evaluate(()=>JSON.stringify(window.bbM8.snapshot().play.render)));
      report.pvp.backend = await page.evaluate(() => window.bbM8.snapshot().view.backend);
      assert.match(report.pvp.backend, /^WebGL$/, 'battle uses the WebGL backend by default');
      await page.screenshot({ path: join(tmpdir(), 'bangbang-local-pvp.png') });
      report.pvp.screenshot = join(tmpdir(), 'bangbang-local-pvp.png');
      if(process.argv.includes('--motion-full-cycle')) {
        await page.evaluate(async()=>{(await import('./motion_policy.js')).motionPolicy.setMode('full');});
        await page.evaluate(()=>window.__bbWorker.postMessage({type:'testPvpFinish'}));
        const result=page.getByTestId('postmatch');
        await result.waitFor({state:'visible',timeout:15000});
        await page.waitForFunction(()=>['title','honors'].includes(document.querySelector('[data-testid="postmatch"]')?.dataset.phase),null,{timeout:10000});
        await page.screenshot({path:join(tmpdir(),'bangbang-postmatch-pvp-full.png')});
        await page.evaluate(async()=>{(await import('./motion_policy.js')).motionPolicy.setMode('reduced');});
        await page.waitForFunction(()=>document.querySelector('[data-testid="postmatch"]')?.dataset.phase==='honors',null,{timeout:15000});
        await page.waitForTimeout(150);
        await page.screenshot({path:join(tmpdir(),'bangbang-postmatch-pvp-reduced.png')});
        await page.getByTestId('postmatch-return-lobby').waitFor({state:'visible',timeout:20000});
        report.motionPostmatch={fullTitle:true,reducedHonors:true,resultsCTA:true};
        await page.getByTestId('postmatch-return-lobby').click({force:true});await waitLobby();
      }
      report.pvp.ok = true;
      report.pvp.stats = stats.pvp;
    } catch (error) {
      report.pvp.ok = Boolean(error.skip);
      if(error.skip) report.pvp.skipped = true;
      else report.pvp.error = error.message;
      report.pvp.stats = stats.pvp;
    }
  } catch (error) {
    if (!error.done) {
      report.fatal = error.stack || String(error);
      report.loading = await page.evaluate(()=>({text:document.querySelector('#bb-loading-text')?.textContent,
        note:document.querySelector('#bb-loading-note')?.textContent,error:document.querySelector('#bb-loading-error')?.textContent})).catch(()=>null);
    }
    if (bootOnly && error.done) {
      report.cache = await page.evaluate(async () => ('serviceWorker' in navigator)
        ? navigator.serviceWorker.ready.then(async () => ({ caches: await caches.keys() })).catch(() => false)
        : false).catch(() => false);
    }
  } finally {
    report.errors = errors;
    report.checks = {
      assetInstall: report.installComplete === true,
      noFatal: !report.fatal && !errors.some(error => error.startsWith('pageerror:')),
      pveScene: bootOnly || report.pve?.ok === true,
      pvpRoom: bootOnly || process.argv.includes('--skip-optional-pvp') || Boolean(report.pvp?.roomMs),
      pvpScene: bootOnly || process.argv.includes('--skip-optional-pvp') || Boolean(report.pvp?.ok),
    };
    report.failed = Object.entries(report.checks).filter(([, ok]) => !ok).map(([name]) => name);
    if (report.failed.length) process.exitCode = 1;
    const printable=process.argv.includes('--compact')
      ?Object.fromEntries(Object.entries(report).map(([key,value])=>[key,
        value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.entries(value).filter(([field])=>field!=='stats'&&field!=='createStats')):value]))
      :report;
    console.log(JSON.stringify(printable, null, 2));
    await context.close();
    server.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
})();
