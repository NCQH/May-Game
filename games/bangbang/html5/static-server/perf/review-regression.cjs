#!/usr/bin/env node
// Review fixes, real IndexedDB and actual worker functions; no production debug API.
// Run: node games/bangbang/html5/static-server/perf/review-regression.cjs
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const { chromium } = require('@playwright/test');
const { createServer } = require('./serve.cjs');

(async () => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const fallback = '/home/ncqh/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    || (existsSync(fallback) ? fallback : undefined) });
  try {
    const page = await browser.newPage();
    // A small same-origin document avoids the multi-GB installer; no saved user profile.
    await page.goto(origin + '/games/bangbang/html5/manifest.webmanifest');
    const workerUrl = origin + '/games/bangbang/html5/static-server/worker.js';
    let source = readFileSync(new URL('../worker.js', `file://${__dirname}/`), 'utf8');
    source = source.replace(/^import[\s\S]*?;\n/gm, '')
      .replaceAll('import.meta.url', JSON.stringify(workerUrl));
    source = source.slice(0, source.lastIndexOf('startOwned().catch'));
    const report = await page.evaluate(async ({ source, workerUrl }) => {
      const root = new URL('../', workerUrl).href;
      const [protocol, sixcube, local, engineProtocol, room, data, crystals, crystalStateModule, meta, account, mail] = await Promise.all([
        import(root + 'protocol.js'), import(root + 'sixcube.js'), import(root + 'static-server/local-state.js'),
        import(root + 'static-server/engine/protocol.js'), import(root + 'static-server/pvp-room/pvp-room.js'),
        import(root + 'static-server/engine/pve-data.js'), import(root + 'm8_crystal_protocol.js'),
        import(root + 'm8_crystal_state.js'), import(root + 'm8_meta_protocol.js'), import(root + 'm8_account_protocol.js'),
        import(root + 'm81329_mail_protocol.js'),
      ]);
      const {parseGarage: unusedGarage, garageFrame: unusedFrame, ...localDeps} = local;
      const deps = { Reader:protocol.Reader, Writer:protocol.Writer, encodeFrame:sixcube.encodeFrame,
        ...localDeps, encodeS1104:engineProtocol.encodeS1104, ...room,
        NAMES:data.NAMES, resolveRequest:data.resolveRequest, crystalReservedCounts:crystalStateModule.crystalReservedCounts,
        buildGarageFrame: local.garageFrame, setProgressProfile() {}, setBag() {},
        preloadPveCatalogs: () => Promise.resolve(), bagLoginFrames: () => [], cityLoginFrames: () => [],
        createPvpBattle() {}, createPveBattle() {} };
      const output = [];
      const fakeSelf = { name: 'player-' + crypto.randomUUID(), postMessage: m => output.push(m) };
      const declarations = `const {${Object.keys(deps).join(',')}} = deps;\n`;
      const api = new Function('deps', 'self', 'setInterval', declarations + source + `
        return { load, enqueue, startOwned, awardFrame, restoreFrames, addInventoryItem,
          battlePacket() { sendBattle('GATE', encodeFrame(1590)); },
          async setup() { profile={name:'Review Test',body:''}; initDone(); await load(); },
          snapshot() { return structuredClone({walletState,inventoryState,mailboxState,garageProgress,
            garageState,crystalState,player:pvp.player,tanks:garageTanks,primary:primaryTank}); },
          setBoards(boards) { crystalState.boards=boards; },
          setMail(rewards) { mailboxState.mails[0].rewards=rewards; mailboxState.mails[0].claimed=false; },
          async grant(type,id,count) { addInventoryItem(type,id,count); await idbSet('inventory',inventoryState); },
          async grantUpgrade() { const t=primaryTank;
            const row=garageCatalog.strengthening[t.tankId+':'+t.level+':'+(t.strength+1)];
            for(const c of row.costs) addInventoryItem(3,c.itemId,c.count);
            await idbSet('inventory',inventoryState); },
          roomPlayer() { return structuredClone(pvp._self()); },
          tankSetup() { const t=garageTanks.find(t=>t.tankId===10000032);
            patchTank(t,{level:1,strength:0,exp:123}); setPrimary(t); return t.uuid; },
          async saveTank() { await persistGarageProgress(primaryTank); },
          clearContainer(type) { inventoryState.get(type).rows=[]; },
          async storeInventory() { await idbSet('inventory',inventoryState); },
          async read(key) { return idbGet(key); },
          async restoreGarage() { for(const t of garageTanks) if(garageProgress[t.uuid]) patchTank(t,garageProgress[t.uuid]); setPrimary(primaryTank); },
        };`)(deps, fakeSelf, () => 0);
      const ok = (condition, message) => { if (!condition) throw new Error(message); };
      await api.setup(); output.length = 0;
      const decoded = () => output.filter(m => m.out).flatMap(m => {
        const stream = Uint8Array.from(m.out);
        return [...local.walkFrames(stream)].map(f => ({ msgId: f.id, payload: stream.slice(f.off + 8, f.off + f.length) }));
      });
      const request = async frame => { output.length = 0; await api.enqueue('GATE', frame); return decoded(); };
      const frame = (id, w) => sixcube.encodeFrame(id, w.finish());
      const W = protocol.Writer;
      // Fault injection aborts an actual IDB transaction, not a mocked persistence result.
      const fault = async (key, run) => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function(value, k) {
          const request = put.call(this, value, k);
          if (k === key) {
            api.battlePacket(); // A battle notification must survive lobby rollback.
            this.transaction.abort();
          }
          return request;
        };
        try { return await run(); } finally { IDBObjectStore.prototype.put = put; }
      };
      const initialCash = api.snapshot().walletState.currency[0];
      const mailId = api.snapshot().mailboxState.mails[0].id;
      const claim = () => mail.encodeMailboxRequest('claim', crypto.randomUUID(), {mail_id:mailId});
      const aborted = await fault('mailbox', () => request(claim()));
      ok(aborted.some(packet => packet.msgId===1590), 'battle notification lost during transaction abort');
      ok((await api.read('wallet-stamina')).currency[0] === initialCash, 'aborted mail changed persisted wallet');
      ok(!api.snapshot().mailboxState.mails[0].claimed, 'aborted mail left claimed in memory');
      await Promise.all([api.enqueue('GATE', claim()), api.enqueue('GATE', claim())]);
      ok(api.snapshot().walletState.currency[0] === initialCash + 1000, 'concurrent mail double grant');
      ok((await api.read('mailbox')).mails[0].claimed, 'mail marker not committed');
      ok((await api.read('wallet-stamina')).currency[0] === initialCash + 1000, 'mail wallet not committed');
      await request(claim());
      ok(api.snapshot().walletState.currency[0] === initialCash + 1000, 'replayed mail granted again');
      api.setMail([{kind:'currency',id:'cash',quantity:1}, {kind:'tank',id:1,quantity:1}]);
      await request(claim());
      ok(api.snapshot().walletState.currency[0]===initialCash+1000, 'unsupported reward partially granted');
      const cash = api.snapshot().walletState.currency[1];
      const cosmetic = {kind:1,goodsId:72801002,coinType:2,price:100,count:1};
      await fault('inventory',()=>request(account.encodePurchase(cosmetic)));
      ok(api.snapshot().walletState.currency[1]===cash, 'failed purchase charged memory');
      ok((await api.read('wallet-stamina')).currency[1]===cash, 'failed purchase charged disk');
      await request(account.encodePurchase(cosmetic));
      ok((await api.read('wallet-stamina')).currency[1]===cash-100, 'purchase did not commit');
      ok((await api.read('inventory')).get(4).rows.some(r=>r.templateId===2801002), 'purchased avatar not durable');
      for (const kind of [8, 19]) {
        const bytes = api.awardFrame(kind, [{type:0,items:[{itemId:5610101,count:1}]}]);
        const packet = crystals.decodeCrystalPacket({msgId:1104,payload:bytes.slice(8)});
        ok(packet.kind === kind && packet.trailingBytes === 0, 'truncated award packet');
      }
      const snap = api.snapshot();
      const crystalId = snap.inventoryState.get(10).rows[0].templateId;
      const countCrystal = () => api.snapshot().inventoryState.get(10).rows
        .filter(r=>r.templateId===crystalId).reduce((n,r)=>n+r.count,0);
      const before = countCrystal();
      let replies = await request(crystals.encodeCrystalSell([crystalId]));
      ok(replies.some(f=>f.msgId===1459) && countCrystal()===before-1, 'normal C426 sell failed');
      const beforeInvalid = countCrystal();
      replies = await request(crystals.encodeCrystalSell([crystalId, 123]));
      ok(countCrystal()===beforeInvalid && replies.some(f=>f.msgId===1501), 'partial invalid sale consumed items');
      await request(crystals.encodeCrystalSell(Array(beforeInvalid+1).fill(crystalId)));
      ok(countCrystal()===beforeInvalid, 'duplicate sale overdraw');
      api.setBoards({1:{boardId:1,name:'Reserved',items:Array(beforeInvalid).fill(crystalId)},
        2:{boardId:2,name:'Same copies',items:Array(beforeInvalid).fill(crystalId)}});
      await request(crystals.encodeCrystalSell([crystalId]));
      ok(countCrystal()===beforeInvalid, 'sold assigned crystal');
      api.setBoards({});
      const craft = crystals.encodeCrystalCraft(5);
      const walletBefore = api.snapshot().walletState.currency[2];
      await fault('inventory', () => request(craft));
      ok(api.snapshot().walletState.currency[2]===walletBefore, 'craft abort changed memory wallet');
      ok((await api.read('wallet-stamina')).currency[2]===walletBefore, 'craft abort charged persisted wallet');
      const slotsBefore = api.snapshot().inventoryState.get(10).rows.length;
      await request(craft); await request(craft);
      ok(api.snapshot().inventoryState.get(10).rows.length===slotsBefore, 'craft creates split stacks');
      ok(api.snapshot().walletState.currency[2]===walletBefore-20, 'identical legitimate crafts deduplicated');
      replies = await request(crystals.encodeCrystalExchange([{recipeId:15640101,count:1}]));
      const award = replies.find(f=>f.msgId===1104);
      ok(award && crystals.decodeCrystalPacket(award).kind===8, 'exchange has no valid award');
      const uuid = api.tankSetup();
      const oldExp = api.snapshot().primary.exp;
      replies = await request(meta.encodeEquipHalo(uuid,5500002));
      ok(replies.some(f=>f.msgId===1160), 'halo failed');
      ok((await api.read('garage-progress'))[uuid].exp===oldExp, 'halo erased experience');
      await api.grantUpgrade();
      const materialsBefore = JSON.stringify((await api.read('inventory')).get(3).rows);
      await fault('garage-progress',()=>request(meta.encodeStrengthenTank(uuid)));
      ok(JSON.stringify((await api.read('inventory')).get(3).rows)===materialsBefore, 'aborted upgrade spent materials');
      ok(api.snapshot().primary.strength===0, 'aborted upgrade changed tank memory');
      await request(meta.encodeStrengthenTank(uuid));
      await api.restoreGarage();
      ok(api.snapshot().player.haloId===5500002, 'restored primary halo missing');
      ok(api.snapshot().player.tankStrength===1 && api.roomPlayer().tankStrength===1,
        'restored strength dropped before battle bridge');
      const pvpBridge = await import(root+'static-server/pvp-battle.js');
      const battle = await pvpBridge.createPvpBattle({player:api.roomPlayer()});
      ok(battle.engine.player.info.tank_strength===1, 'PvP bridge dropped strength');
      // Full saved container reset, even when capture originally had content.
      api.clearContainer(3);
      const resets = api.restoreFrames().flatMap(stream=>[...local.walkFrames(stream)].map(f=>({msgId:f.id,payload:stream.slice(8)})));
      const empty = resets.filter(f=>f.msgId===1100).map(protocol.decodePacket).find(p=>p.containerType===3);
      ok(empty && empty.items.length===0 && empty.notifyType===3, 'empty reset missing');
      // Another tab/worker cannot acquire this profile while a lock is held.
      let release, acquired;
      const ready = new Promise(r=>acquired=r);
      const held = navigator.locks.request(`bangbang-save:bangbang-offline:${fakeSelf.name}`, async()=>{
        acquired(); await new Promise(r=>release=r);
      });
      await ready;
      let blocked = false;
      try { await api.startOwned(); } catch(e) { blocked=/tab khác/.test(e.message); }
      release(); await held;
      ok(blocked, 'same-profile second writer not rejected');
      return {mailConcurrent:true,mailAbort:true,wireAwards:true,crystalSale:true,craftAbort:true,
        stackMerge:true,experience:true,emptyReset:true,profileLock:true};
    }, { source, workerUrl });
    assert.ok(Object.values(report).every(Boolean));
    const startup = readFileSync(new URL('../../startup.js', `file://${__dirname}/`), 'utf8');
    const install = startup.slice(startup.indexOf('async function installAssets()'), startup.indexOf('function renderPlayers()'));
    await page.evaluate(async install => {
      const name='review-test-cache-v999', app='/games/bangbang/html5/';
      const manifestPath=app+'review-manifest.json';
      const asset=app+'review-already-cached.js';
      const cache=await caches.open(name);
      await cache.put(asset,new Response('cached'));
      await cache.put(manifestPath,new Response(JSON.stringify({cache:name,assets:[asset],essential:[manifestPath]}),
        {headers:{'Content-Type':'application/json'}}));
      const requests=[];
      const offline=async url=>{requests.push(String(url));throw new TypeError('offline');};
      const byId=()=>({textContent:''});
      const fn=new Function('cacheName','manifestPath','app','byId','progress','fetch',
        install+'\nreturn installAssets();');
      await fn(name,manifestPath,app,byId,()=>{},offline);
      if(requests.some(url=>url.endsWith('review-already-cached.js'))) throw new Error('offline cache hit fetched network');
      await caches.delete(name);
    }, install);
    console.log('review-regression OK', JSON.stringify({...report,offlineWarmInstall:true}));
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
