// Run: node games/bangbang/html5/static-server/engine/economy.test.js
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {OfflineEconomy} from '../economy.js';
import {encodeEconomyRequest,decodeEconomyPacket} from '../../m81332_economy_protocol.js';
const catalog=JSON.parse(await readFile(new URL('../economy-catalog.json',import.meta.url)));
const row={uuid:'test-item',templateId:3000148,count:4,slotNo:1,extFlag:0,level:0,exp:0,upgradeLevel:0,rank:0,wire:new Uint8Array(60)};
const state={inventory:new Map([[3,{rows:[row]}]]),wallet:{currency:[10,0,0,0,0,0]},companions:{active:''},garage:{}};
const receipts=new Map();let commits=0;
const service=new OfflineEconomy({guard(){},snapshot:()=>state,catalog:async()=>catalog,
 receipt:async(id,op)=>receipts.get(op),commit:async(id,plan,receipt)=>{Object.assign(state,plan.state);receipts.set(receipt.operation_id,receipt);commits++;}});
const intent={kind:'sell',items:[{container:3,uuid:row.uuid,template_id:row.templateId,count:4,slot_no:1,quantity:2}]};
async function request(action,op,values={}){const frame=encodeEconomyRequest(action,'request_'+action,op,values);const result=await service.handle(60004,frame.subarray(8));return decodeEconomyPacket({msgId:60005,payload:result.subarray(8)}).economy;}
const preview=await request('preview','sale_1',{intent});assert.equal(preview.status,'preview');assert.equal(commits,0);assert.equal(state.wallet.currency[0],10);
const applied=await request('apply','sale_1',{intent,proof:preview.proof});assert.equal(applied.status,'committed');assert.equal(state.wallet.currency[0],12);assert.equal(state.inventory.get(3).rows[0].count,2);
await request('apply','sale_1',{intent,proof:preview.proof});assert.equal(commits,1);
assert.equal((await request('status','sale_1')).status,'committed');assert.equal((await request('status','absent')).status,'not_committed');
const stale=await request('apply','sale_2',{intent,proof:preview.proof});assert.equal(stale.ok,false);assert.equal(commits,1);
// In-memory fixtures only: no browser, save, account or IndexedDB mutation.
const item=(uuid,templateId,count,slotNo,extra={})=>({uuid,templateId,count,slotNo,extFlag:0,
 lifeTime:0,level:1,exp:0,upgradeLevel:0,rank:0,...extra});
const ref=(row,container,quantity)=>({container,uuid:row.uuid,template_id:row.templateId,
 count:row.count,slot_no:row.slotNo,...(quantity===undefined?{}:{quantity})});
const helper=item('helper',4100000,1,0),chip=item('chip',3700002,100,0);
state.inventory.set(5,{rows:[helper]});state.inventory.set(3,{rows:[chip]});
const feed={kind:'feed',helper:ref(helper,5),chips:[ref(chip,3)],level:1,exp:0};
const feedQuote=await request('preview','feed_ok',{intent:feed});
assert.equal(feedQuote.status,'preview');assert.equal(helper.level,1);
const need=Number(catalog.levels[1]),gain=Number(catalog.items[3700002].iReuseA),used=Math.ceil(need/gain);
assert.equal(feedQuote.quote.required_count,used);
assert.equal((await request('apply','feed_ok',{intent:feed,proof:feedQuote.proof})).status,'committed');
assert.equal(state.inventory.get(5).rows[0].level,2);
assert.equal(state.inventory.get(5).rows[0].exp,used*gain-need);
assert.equal(state.inventory.get(3).rows[0].count,100-used);
const pet=state.inventory.get(5).rows[0];state.companions.active=pet.uuid;
const split={kind:'dismantle',items:[ref(pet,5,1)]};
const active=await request('preview','split_active',{intent:split});assert.equal(active.error.code,'helper_equipped');
state.companions.active='';pet.extFlag=2;
assert.equal((await request('preview','split_locked',{intent:split})).error.code,'item_locked');
pet.extFlag=0;
const splitQuote=await request('preview','split_ok',{intent:split});
const cash=state.wallet.currency[0];
await request('apply','split_ok',{intent:split,proof:splitQuote.proof});
assert.equal(state.wallet.currency[0],cash+10);assert.equal(state.inventory.get(5).rows.length,0);
await request('apply','split_ok',{intent:split,proof:splitQuote.proof});assert.equal(state.wallet.currency[0],cash+10);
const remainingChip=state.inventory.get(3).rows[0];
const saleFresh={kind:'sell',items:[ref(remainingChip,3,1)]};
const oldQuote=await request('preview','changed_revision',{intent:saleFresh});
state.wallet.currency[1]++;
assert.equal((await request('apply','changed_revision',{intent:saleFresh,proof:oldQuote.proof})).error.code,'preview_stale');
const proofQuote=await request('preview','proof_checks',{intent:saleFresh});
const originalNow=Date.now;
try{Date.now=()=>proofQuote.proof.expires+1;
 assert.equal((await request('apply','proof_checks',{intent:saleFresh,proof:proofQuote.proof})).error.code,'preview_stale');
}finally{Date.now=originalNow;}
const tampered={...proofQuote.proof,token:'0'.repeat(64)};
assert.equal((await request('apply','proof_checks',{intent:saleFresh,proof:tampered})).error.code,'preview_stale');
assert.equal((await request('apply','sale_1',{intent:saleFresh,proof:proofQuote.proof})).error.code,'operation_conflict');
const cap=Number(catalog.helpers[catalog.items[4100000].iReuseA].iLevelLimit);
const capPet=item('cap-helper',4100000,1,0,{level:cap-1,exp:Number(catalog.levels[cap-1])-1});
const capChip=item('cap-chip',3700002,2,0);
state.inventory.set(5,{rows:[capPet]});state.inventory.set(3,{rows:[capChip]});
const capIntent={kind:'feed',helper:ref(capPet,5),chips:[ref(capChip,3)],level:cap-1,exp:capPet.exp};
const capRejected=await request('preview','cap_no_consent',{intent:capIntent});
assert.equal(capRejected.error.code,'cap_remainder');assert.equal(capPet.level,cap-1);assert.equal(capChip.count,2);
const agreed={...capIntent,discard_exp:gain-1};
const capQuote=await request('preview','cap_consent',{intent:agreed});assert.equal(capQuote.status,'preview');
await request('apply','cap_consent',{intent:agreed,proof:capQuote.proof});
assert.equal(state.inventory.get(5).rows[0].level,cap);assert.equal(state.inventory.get(5).rows[0].exp,0);
assert.equal(state.inventory.get(3).rows[0].count,1);
const fullPet=state.inventory.get(5).rows[0],lastChip=state.inventory.get(3).rows[0];
assert.equal((await request('preview','feed_capped',{intent:{kind:'feed',helper:ref(fullPet,5),chips:[ref(lastChip,3)],level:cap,exp:0}})).error.code,'helper_capped');
console.log('Economy feed cap/discard consent, proof expiry/tamper, conflict, protection and replay passed');
