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
  const createPlayer = async (name) => {
    await page.locator('#bb-player-new').click();
    await page.locator('#bb-create-name').fill(name);
    await page.locator('#bb-create-submit').click();
    await waitLobby().catch(async error => {
      console.error('CREATE DIAGNOSTICS',await page.evaluate(()=>({status:document.querySelector('#bb-create-status')?.textContent,
        player:document.querySelector('#bb-player-status')?.textContent,offline:window.__bbOffline?.profile,
        state:window.bbM8?.snapshot?.().phase,workers:window.__bbWorker?.constructor?.name})));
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

    const selectedTank = () => page.evaluate(() => window.bbM8.snapshot().meta.tanks.find(tank => tank.selected)?.tankId);
    const waitRoom = (mapId) => page.waitForFunction(id => {
      const { play } = window.bbM8.snapshot();
      return play.phase === 'room' && play.room.mapId === id && !play.busy;
    }, mapId, { timeout: 10000 });
    const initialTank = await selectedTank();
    await page.getByTestId('m8-switch-tank').click({ force: true });
    const choice = page.getByTestId(/^garage-tank-\d+$/);
    await choice.first().waitFor();
    const newTank = (await choice.evaluateAll(nodes => nodes.map(node => Number(node.dataset.testid.split('-').pop())))).find(id => id !== initialTank);
    assert.ok(newTank);
    await page.getByTestId(`garage-tank-${newTank}`).click({ force: true });
    await page.getByTestId('garage-primary').click({ force: true });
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
      step('quick-join PvP room');
      await page.getByTestId('m82-quick-join').click({ force: true, timeout: 10000 });
      await page.waitForFunction(
        () => window.bbM8?.snapshot?.().play?.phase === 'room'
          && window.bbM8.snapshot().play.room?.roomType !== 4, null, { timeout: 30000 });
      await page.locator('[data-testid="m81-room-close"]').waitFor({ state: 'visible', timeout: 30000 });
      step('PvP room ready');
      report.pvp.roomMs = Date.now() - pvpStart;

      step('PvP: start match');
      if (await page.locator('[data-testid="m8-ready"]').isVisible().catch(() => false)) {
        await page.locator('[data-testid="m8-ready"]').click({ force: true });
      }
      await page.locator('[data-testid="m8-start"]').waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForFunction(() => !document.querySelector('[data-testid="m8-start"]')?.disabled,
        null, { timeout: 10000 });
      await page.locator('[data-testid="m8-start"]').click({ force: true });
      await page.locator('[data-testid="m8-confirm"]').waitFor({ state: 'visible', timeout: 30000 });
      await page.locator('[data-testid="m8-select-10000044"]').click({ force: true });
      await page.waitForFunction(()=>!window.bbM8.snapshot().play.busy,null,{timeout:10000});
      await page.locator('[data-testid="m8-confirm"]').click();
      await page.waitForFunction(
        () => window.bbM8?.snapshot?.().play?.phase === 'scene', null, { timeout });
      await page.waitForTimeout(1500);
      report.pvp.supported = await page.evaluate(
        () => Boolean(window.bbM8?.snapshot?.().play?.render?.supported));
      if (!report.pvp.supported) throw new Error('PvP scene assets are unsupported');
      await page.screenshot({ path: join(tmpdir(), 'bangbang-local-pvp.png') });
      report.pvp.screenshot = join(tmpdir(), 'bangbang-local-pvp.png');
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
    console.log(JSON.stringify(report, null, 2));
    await context.close();
    server.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
})();
