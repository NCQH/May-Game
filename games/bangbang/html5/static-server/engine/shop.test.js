// Run: node games/bangbang/html5/static-server/engine/shop.test.js
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {OfflineEconomy} from '../economy.js';
import {shopPlan,publicShop,selectShop} from '../shop.js';
import {encodeShopRequest,decodeShopPacket} from '../../m81345_shop_protocol.js';
const catalog=JSON.parse(await readFile(new URL('../economy-catalog.json',import.meta.url)));
const offer=catalog.shop.offers.find(o=>o.grantKind==='item'&&!o.autoUse&&!catalog.shop.boxes[o.itemId]&&o.payments[0].coinType===1);
assert.ok(offer);
let state={inventory:new Map(),wallet:{currency:[1000000,1000000,1000000,0,0,0]},companions:{active:''},tanks:[],garage:{}};
const receipts=new Map();let commits=0;
const grant=(draft,reward,descriptor)=>{const container=draft.inventory.get(descriptor.container)||{rows:[]};draft.inventory.set(descriptor.container,container);
 container.rows.push({templateId:reward.id,count:reward.quantity,uuid:'grant',slotNo:0});};
const service=new OfflineEconomy({snapshot:()=>state,guard(){},catalog:async()=>catalog,receipt:async(id,op)=>receipts.get(op),
 shopPlan:(s,i,c)=>shopPlan(s,i,c,grant),selectShop,commit:async(id,plan,r)=>{state=plan.state;receipts.set(r.operation_id,r);commits++;}});
const intent={kind:'buy',goods_id:offer.goodsId,payment:offer.payments[0].key,quantity:1};
async function request(action,op,values={}){const f=encodeShopRequest(action,'shop_'+action,op,values),r=await service.handle(60008,f.subarray(8));return decodeShopPacket({msgId:60009,payload:r.subarray(8)}).normalShop;}
const before=state.wallet.currency[0],p=await request('preview','buy1',{intent});assert.equal(p.status,'preview');assert.equal(commits,0);
const result=await request('apply','buy1',{intent,proof:p.proof});assert.equal(result.status,'committed');assert.equal(state.wallet.currency[0],before-offer.payments[0].price);
await request('apply','buy1',{intent,proof:p.proof});assert.equal(commits,1);assert.equal((await request('status','buy1')).status,'committed');
assert.equal(publicShop(catalog).offers.length,207);assert.equal(Object.keys(publicShop(catalog).boxes).length,25);
const boxRow={uuid:'box',templateId:2009302,count:1,slotNo:0,extFlag:0,lifeTime:0};
const boxState={inventory:new Map([[2,{rows:[boxRow]}]]),wallet:{currency:[0,0,0,0,0,0]},companions:{active:''},tanks:[],garage:{}};
const boxIntent={kind:'open_box',item:{container:2,uuid:'box',template_id:2009302,count:1,slot_no:0}};
const plan=shopPlan(boxState,boxIntent,catalog,grant);
assert.equal(plan.values.filter(v=>v.outcome==='main').length,1);
assert.equal(plan.values.filter(v=>v.outcome==='material').length,4);
assert.equal(boxState.inventory.get(2).rows[0].count,1,'planning preserves box');
assert.ok(plan.values.every(v=>v.state.inventory.get(2).rows.length===0),'every outcome consumes exactly one');
const nativeRandom=crypto.getRandomValues.bind(crypto);
try {
 for(const [draw,outcome] of [[0,'main'],[99,'material']]) {
  crypto.getRandomValues=array=>{array.fill(draw);return array;};
  assert.equal(selectShop(plan).outcome,outcome);
 }
}finally{crypto.getRandomValues=nativeRandom;}
const owned=structuredClone(boxState);owned.tanks=[{tankId:10000052}];
assert.throws(()=>shopPlan(owned,boxIntent,catalog,grant),error=>error.code==='already_owned');
assert.equal(owned.inventory.get(2).rows[0].count,1,'ownership refusal preserves box');
let branches=0;
assert.throws(()=>shopPlan(boxState,boxIntent,catalog,()=>{if(++branches===3)throw Error('bag full');}),/bag full/);
assert.equal(boxState.inventory.get(2).rows[0].count,1,'failed outcome preflight preserves original state');
const poor=structuredClone(state);poor.wallet.currency=[0,0,0,0,0,0];
assert.throws(()=>shopPlan(poor,intent,catalog,grant),error=>error.code==='insufficient_funds');
console.log('Shop purchase/replay, both random pools, all-outcome preflight, ownership and insufficient funds passed');
