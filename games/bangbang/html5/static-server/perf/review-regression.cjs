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
    const report = await page.evaluate(async ({ source, workerUrl, garageReloadOnly, grantIntegrationOnly }) => {
      const root = new URL('../', workerUrl).href;
      const [protocol, sixcube, local, engineProtocol, room, data, crystals, crystalStateModule, meta, account, mail] = await Promise.all([
        import(root + 'protocol.js'), import(root + 'sixcube.js'), import(root + 'static-server/local-state.js'),
        import(root + 'static-server/engine/protocol.js'), import(root + 'static-server/pvp-room/pvp-room.js'),
        import(root + 'static-server/engine/pve-data.js'), import(root + 'm8_crystal_protocol.js'),
        import(root + 'm8_crystal_state.js'), import(root + 'm8_meta_protocol.js'), import(root + 'm8_account_protocol.js'),
        import(root + 'm81329_mail_protocol.js'),
      ]);
      const companionMath=await import(root+'m81314_companion_math.js');
      const levelProgress=await import(root+'static-server/level-progress.js');
      const questModule=await import(root+'static-server/quests.js');
      const [economyModule,shopModule,economyWire,shopWire]=await Promise.all([
        import(root+'static-server/economy.js'),import(root+'static-server/shop.js'),
        import(root+'m81332_economy_protocol.js'),import(root+'m81345_shop_protocol.js')]);
      const {parseGarage: unusedGarage, garageFrame: unusedFrame, ...localDeps} = local;
      const deps = { Reader:protocol.Reader, Writer:protocol.Writer, encodeFrame:sixcube.encodeFrame,
        ...localDeps, encodeS1104:engineProtocol.encodeS1104, ...room,
        OfflineEconomy:economyModule.OfflineEconomy,shopPlan:shopModule.shopPlan,selectShop:shopModule.selectShop,
        companionAttributes:companionMath.companionAttributes,
        addExperience:levelProgress.addExperience,
        normalizeQuestState:questModule.normalizeQuestState,questSnapshot:questModule.questSnapshot,
        applyQuestEvent:questModule.applyQuestEvent,initQuestProgress:questModule.initQuestProgress,
        claimQuest:questModule.claimQuest,
        NAMES:data.NAMES, resolveRequest:data.resolveRequest, crystalReservedCounts:crystalStateModule.crystalReservedCounts,
        buildGarageFrame: local.garageFrame, setProgressProfile() {}, setBag() {},
        preloadPveCatalogs: () => Promise.resolve(), bagLoginFrames: () => [], cityLoginFrames: () => [],
        createPvpBattle() {}, createPveBattle() {} };
      const output = [];
      const fakeSelf = { name: 'player-' + crypto.randomUUID(), postMessage: m => output.push(m), __reviewLegacy: true };
      const declarations = `const {${Object.keys(deps).join(',')}} = deps;\n`;
      const makeApi = () => new Function('deps', 'self', 'setInterval', declarations + source + `
        return { load, enqueue, startOwned, awardFrame, restoreFrames, addInventoryItem,
          battlePacket() { sendBattle('GATE', encodeFrame(1590)); },
          async setup() { profile={name:'Review Test',body:''}; initDone(); await load(); },
          snapshot() { return structuredClone({walletState,inventoryState,mailboxState,garageProgress,
            garageState,crystalState,companionState,player:pvp.player,tanks:garageTanks,primary:primaryTank}); },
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
          async grantIntegrationSetup() {
            const tank=garageTanks.find(t=>t.tankId===10000003);
            garageTanks.splice(garageTanks.indexOf(tank),1);await persistGarageProgress(primaryTank);
            const catalog=await offlineEconomy.adapter.catalog();
            const skin=catalog.shop.offers.find(o=>o.containerType===6&&!o.autoUse&&!catalog.shop.boxes[o.itemId]
              &&o.payments.some(p=>p.price>0&&p.price<30000));
            if(!skin)throw Error('Catalog has no skin fixture offer');
            const skins=inventoryState.get(6);
            if(skins)skins.rows=skins.rows.filter(row=>row.templateId!==skin.itemId);
            addInventoryItem(5,4100000,1);addInventoryItem(3,3700002,100);
            const pet=inventoryState.get(5).rows.find(r=>r.templateId===4100000);
            patchItem(pet,{level:1,exp:0});companionState.active=pet.uuid;
            await idbSet('inventory',inventoryState);await idbSet('companions',companionState);
            return pet.uuid;
          },
          async seedReloadTank() {
            const original=garageTanks.find(t=>t.tankId===10000032);
            const tank=readTankInstance(new R(new Uint8Array(original.wire)));
            tank.uuid='reload-fixture-'+crypto.randomUUID();
            const oldLength=tank.wire[0]|tank.wire[1]<<8;
            tank.wire=new Writer().string(tank.uuid).add(tank.wire.subarray(2+oldLength)).finish();
            const parsed=readTankInstance(new R(tank.wire));
            patchTank(parsed,{level:2,exp:321,strength:1,haloId:5500002});
            garageTanks.push(parsed);setPrimary(parsed);
            await persistGarageProgress(parsed);await idbSet('primary-tank',parsed.uuid);
            return {uuid:parsed.uuid,tankId:parsed.tankId,level:parsed.level,exp:parsed.exp,
              strength:parsed.strength,haloId:parsed.haloId,externalId:parsed.externalId};
          },
          clearContainer(type) { inventoryState.get(type).rows=[]; },
          async storeInventory() { await idbSet('inventory',inventoryState); },
          async read(key) { return idbGet(key); },
          async restoreGarage() { for(const t of garageTanks) if(garageProgress[t.uuid]) patchTank(t,garageProgress[t.uuid]); setPrimary(primaryTank); },
        };`)(deps, fakeSelf, () => 0);
      let api=makeApi();
      const ok = (condition, message) => { if (!condition) throw new Error(message); };
      await api.setup(); output.length = 0;
      if (garageReloadOnly) {
        const before=api.snapshot().tanks.length, expected=await api.seedReloadTank();
        const verify=()=>{
          const state=api.snapshot(),matches=state.tanks.filter(t=>t.uuid===expected.uuid);
          ok(state.tanks.length===before+1,'garage count changed or duplicated after reload');
          ok(matches.length===1,'saved-only tank missing/duplicated');
          for(const key of ['tankId','level','exp','strength','haloId','externalId'])ok(matches[0][key]===expected[key],'reload tank field mismatch: '+key);
          ok(state.primary.uuid===expected.uuid,'primary UUID not restored');
          ok(state.player.tankLevel===expected.level&&state.player.tankStrength===expected.strength,'derived battle stats not restored');
        };
        api=makeApi();await api.setup();verify();
        await api.load();verify();await api.load();verify();
        const saved=await api.read('garage-state');
        ok(saved.rows.filter(t=>t.uuid===expected.uuid).length===1,'persisted garage duplicated');
        return {garageReload:true,freshWorker:true,repeatedLoads:3,fieldsRestored:true,primaryRestored:true,savedOnlyTank:true};
      }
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
      if(grantIntegrationOnly) {
        const petUuid=await api.grantIntegrationSetup();
        const catalog=await(await fetch(root+'static-server/economy-catalog.json')).json();
        const call=async(id,action,op,values={})=>{
          const wire=id===60008?shopWire:economyWire;
          const encode=id===60008?wire.encodeShopRequest:wire.encodeEconomyRequest;
          const decode=id===60008?wire.decodeShopPacket:wire.decodeEconomyPacket;
          const packets=await request(encode(action,'integration_'+action,op,values));
          const packet=packets.find(p=>p.msgId===id+1);
          ok(packet,'extension reply missing '+JSON.stringify({id,action,op,packetIds:packets.map(p=>p.msgId)}));const result=decode(packet);
          if(!(result.normalShop||result.economy).ok)console.error('GRANT INTEGRATION REFUSAL',JSON.stringify({id,action,op,value:result.normalShop||result.economy}));
          return {packets,value:result.normalShop||result.economy};
        };
        for(const [kind,select] of [['tank',o=>o.grantKind==='tank'&&o.itemId===10000003],
          ['skin',o=>o.containerType===6&&!o.autoUse&&!catalog.shop.boxes[o.itemId]],
          ['helperBox',o=>o.tab===6&&o.itemId===2005001]]) {
          const owned=api.snapshot().inventoryState;
          const offer=catalog.shop.offers.find(o=>select(o)
            &&(kind!=='skin'||!owned.get(6)?.rows.some(r=>r.templateId===o.itemId&&r.count>0))
            &&o.payments.some(p=>p.price>0&&p.price<30000));
          ok(offer,'missing integration offer '+kind);const payment=offer.payments.find(p=>p.price>0&&p.price<30000);
          const intent={kind:'buy',goods_id:offer.goodsId,payment:payment.key,quantity:1};
          const quote=(await call(60008,'preview','grant_'+kind,{intent})).value;
          ok(quote.status==='preview','grant quote '+kind+': '+JSON.stringify(quote));
          const applied=await call(60008,'apply','grant_'+kind,{intent,proof:quote.proof});
          ok(applied.value.status==='committed','grant apply '+kind+': '+JSON.stringify(applied.value));
          await api.load();
          if(kind==='tank')ok(api.snapshot().tanks.some(t=>t.tankId===offer.itemId&&t.level===1),'tank purchase lost after reload');
          else ok(api.snapshot().inventoryState.get(offer.containerType)?.rows.some(r=>r.templateId===offer.itemId&&r.count>0),kind+' grant lost');
          ok((await call(60008,'status','grant_'+kind)).value.status==='committed','grant receipt lost');
        }
        const egg=api.snapshot().inventoryState.get(2).rows.find(r=>r.templateId===2005001);
        const eggIntent={kind:'open_box',item:{container:2,uuid:egg.uuid,template_id:egg.templateId,count:egg.count,slot_no:egg.slotNo}};
        const eggQuote=(await call(60008,'preview','helper_open',{intent:eggIntent})).value;
        ok(eggQuote.status==='preview','helper egg preview');
        const random=crypto.getRandomValues.bind(crypto);
        let opened;
        try{crypto.getRandomValues=array=>{array.fill(0);return array;};
          opened=await call(60008,'apply','helper_open',{intent:eggIntent,proof:eggQuote.proof});
        }finally{crypto.getRandomValues=random;}
        ok(opened.value.status==='committed'&&opened.value.receipt.outcome==='main','helper main outcome');
        await api.load();ok(api.snapshot().inventoryState.get(5).rows.some(r=>r.templateId===4440001),'helper box grant lost on reload');
        const state=api.snapshot(),pet=state.inventoryState.get(5).rows.find(r=>r.uuid===petUuid);
        const chip=state.inventoryState.get(3).rows.find(r=>r.templateId===3700002);
        const ref=(r,container)=>({container,uuid:r.uuid,template_id:r.templateId,count:r.count,slot_no:r.slotNo});
        const intent={kind:'feed',helper:ref(pet,5),chips:[ref(chip,3)],level:pet.level,exp:pet.exp};
        const quote=(await call(60004,'preview','active_feed',{intent})).value;
        ok(quote.status==='preview','active feed quote');
        const applied=await call(60004,'apply','active_feed',{intent,proof:quote.proof});
        ok(applied.value.status==='committed','active feed apply');
        const notification=applied.packets.find(p=>p.msgId===1106);
        ok(notification,'feed native notification missing');
        const {decodePvePacket}=await import(root+'m81314_protocol.js');
        const decoded=decodePvePacket(notification);
        ok(decoded.action===31&&decoded.success===1,'feed notification action/success');
        const after=api.snapshot(),fed=after.inventoryState.get(5).rows.find(r=>r.uuid===petUuid);
        const booster=catalog.helpers[catalog.items[fed.templateId].iReuseA];
        const tables={costs:new Map(catalog.costs.map(r=>[`${r.nType}:${r.nLevel}`,r]))};
        const expected=companionMath.companionAttributes(tables,fed,booster).score;
        ok(after.companionState.score===expected,'active helper score mismatch');
        await api.load();ok(api.snapshot().companionState.score===expected,'helper score lost on reload');
        return {shopTankReload:true,shopSkinReload:true,shopHelperReload:true,activeFeedScore:true,nativeFeedPacket:true};
      }
      // Extension requests go through the actual serialized worker dispatcher.
      await api.grant(3,3000148,8);
      const saleRow=api.snapshot().inventoryState.get(3).rows.find(r=>r.templateId===3000148);
      const sale={kind:'sell',items:[{container:3,uuid:saleRow.uuid,template_id:saleRow.templateId,
        count:saleRow.count,slot_no:saleRow.slotNo,quantity:2}]};
      const ext=async(action,op,values={})=>{
        const packets=await request(economyWire.encodeEconomyRequest(action,'req_'+action,op,values));
        const packet=packets.find(p=>p.msgId===60005);
        return {packets,value:packet&&economyWire.decodeEconomyPacket(packet).economy};
      };
      const beforeSale=api.snapshot().walletState.currency[0];
      const quote=(await ext('preview','sale_abort',{intent:sale})).value;
      ok(quote?.status==='preview','economy actual worker preview missing');
      ok(api.snapshot().walletState.currency[0]===beforeSale,'preview mutated wallet');
      const failedSale=await fault('extension-receipt:60004:sale_abort',()=>ext('apply','sale_abort',{intent:sale,proof:quote.proof}));
      ok(failedSale.value?.ok===false&&failedSale.value.error.code==='storage_failed','sale abort missing JSON storage_failed');
      ok(failedSale.value.operation_id==='sale_abort'&&failedSale.value.request_id==='req_apply','sale abort response identity mismatch');
      ok(failedSale.value.error.not_committed===true,'sale abort commitment status incorrect');
      ok(!failedSale.packets.some(p=>p.msgId===1039||p.msgId===1100),'sale abort leaked mutation snapshot');
      ok((await ext('status','sale_abort')).value.status==='not_committed','aborted sale status incorrect');
      ok(api.snapshot().walletState.currency[0]===beforeSale,'sale abort memory wallet changed');
      ok((await api.read('wallet-stamina')).currency[0]===beforeSale,'sale abort disk wallet changed');
      ok(!await api.read('extension-receipt:60004:sale_abort'),'aborted receipt persisted');
      const salePreview=(await ext('preview','sale_ok',{intent:sale})).value;
      await Promise.all([api.enqueue('GATE',economyWire.encodeEconomyRequest('apply','apply_one','sale_ok',{intent:sale,proof:salePreview.proof})),
        api.enqueue('GATE',economyWire.encodeEconomyRequest('apply','apply_two','sale_ok',{intent:sale,proof:salePreview.proof}))]);
      ok(api.snapshot().walletState.currency[0]===beforeSale+2,'duplicate extension apply credited twice');
      ok((await ext('status','sale_ok')).value?.status==='committed','receipt status missing');
      await api.load();
      ok((await ext('status','sale_ok')).value?.status==='committed','receipt lost after reload');
      const shopCatalog=await(await fetch(root+'static-server/economy-catalog.json')).json();
      const offer=shopCatalog.shop.offers.find(o=>o.grantKind==='item'&&!o.autoUse&&!shopCatalog.shop.boxes[o.itemId]
        &&o.payments.some(p=>p.coinType===1&&p.price<1000));
      ok(offer,'shop test offer missing');
      const payment=offer.payments.find(p=>p.coinType===1&&p.price<1000);
      const buy={kind:'buy',goods_id:offer.goodsId,payment:payment.key,quantity:1};
      const shopExt=async(action,op,values={})=>{
        const packets=await request(shopWire.encodeShopRequest(action,'shop_'+action,op,values));
        const packet=packets.find(p=>p.msgId===60009);
        return {packets,value:packet&&shopWire.decodeShopPacket(packet).normalShop};
      };
      const purchaseBefore=api.snapshot().walletState.currency[0];
      const buyQuote=(await shopExt('preview','buy_abort',{intent:buy})).value;
      ok(buyQuote?.status==='preview','worker shop preview missing');
      const failedBuy=await fault('extension-receipt:60008:buy_abort',()=>shopExt('apply','buy_abort',{intent:buy,proof:buyQuote.proof}));
      ok(failedBuy.value?.ok===false&&failedBuy.value.error.code==='storage_failed','shop abort missing JSON storage_failed');
      ok(failedBuy.value.operation_id==='buy_abort'&&failedBuy.value.request_id==='shop_apply','shop abort response identity mismatch');
      ok(failedBuy.value.error.not_committed===true,'shop abort commitment status incorrect');
      ok(!failedBuy.packets.some(p=>[1039,1100,1150].includes(p.msgId)),'shop abort leaked success snapshots');
      ok(!await api.read('extension-receipt:60008:buy_abort'),'aborted shop receipt persisted');
      ok((await shopExt('status','buy_abort')).value.status==='not_committed','aborted shop status incorrect');
      ok(api.snapshot().walletState.currency[0]===purchaseBefore,'shop abort memory wallet changed');
      ok((await api.read('wallet-stamina')).currency[0]===purchaseBefore,'shop abort disk wallet changed');
      const buyAgain=(await shopExt('preview','buy_ok',{intent:buy})).value;
      ok((await shopExt('apply','buy_ok',{intent:buy,proof:buyAgain.proof})).value?.status==='committed','shop apply not committed');
      await api.load();
      ok((await shopExt('status','buy_ok')).value?.status==='committed','shop receipt lost on reload');
      ok(api.snapshot().walletState.currency[0]===purchaseBefore-payment.price,'shop debit/reload mismatch');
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
      return {economyStorageError:true,shopStorageError:true,receiptAbortStatus:true,mailConcurrent:true,mailAbort:true,wireAwards:true,crystalSale:true,craftAbort:true,
        stackMerge:true,experience:true,emptyReset:true,profileLock:true};
    }, { source, workerUrl, garageReloadOnly:process.argv.includes('--garage-reload-only'),grantIntegrationOnly:process.argv.includes('--grant-integration-only') });
    assert.ok(Object.values(report).every(Boolean));
    if(process.argv.includes('--garage-reload-only')||process.argv.includes('--grant-integration-only')) { console.log('garage/grant integration OK',JSON.stringify(report));return; }
    // Full offline installer now has its own real Cache Storage regression.
    require('node:child_process').execFileSync(process.execPath,
      [require('node:path').join(__dirname,'asset-cache.test.cjs')],{stdio:'inherit',timeout:60000,
        env:{...process.env,PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||browser.browserType().executablePath()}});
    console.log('review-regression OK', JSON.stringify({...report,offlineWarmInstall:true}));
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(JSON.stringify({test:'review-regression',ok:false,message:error.message,stack:error.stack})); process.exitCode = 1; });
