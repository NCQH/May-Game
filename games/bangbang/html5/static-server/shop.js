import {fail,lookup,protect} from './economy.js';
const MAX=0x7fffffff;
export function rewardDescriptor(reward,catalog){
 const row=catalog.shop.rewards[reward.kind+':'+reward.id];if(!row)fail('reward_unsupported','Phần thưởng chưa hỗ trợ.');
 return {kind:reward.kind,id:reward.kind==='currency'?({cash:1,golden:2,gift:3})[reward.id]:reward.id,
  name:row.name,quantity:reward.quantity,category:row.category,...(row.container?{container:row.container}:{})};
}
function boxView(box,catalog){
 const value={};for(const key of ['itemId','name','mode','main_percent','material_percent','duplicate_policy'])if(key in box)value[key]=box[key];
 for(const key of ['main_rewards','material_rewards','fixed_rewards'])if(box[key])value[key]=box[key].map(r=>rewardDescriptor(r,catalog));
 return value;
}
export function publicShop(catalog){const s=catalog.shop;return {v:1,revision:s.revision,tabs:s.tabs,offers:s.offers,boxes:Object.fromEntries(Object.entries(s.boxes).map(([id,b])=>[id,boxView(b,catalog)]))};}
function owned(state,reward,descriptor){
 if(reward.kind==='tank')return (state.tanks||[]).some(t=>t.tankId===reward.id);
 return descriptor.unique&&state.inventory.get(descriptor.container)?.rows.some(r=>r.templateId===reward.id&&r.count>0);
}
export function shopPlan(state,intent,catalog,grant){
 const source=catalog.shop;
 const preflight=(rewards,consume)=>{
  const draft=structuredClone(state);
  for(const reward of rewards){
   const descriptor=source.rewards[reward.kind+':'+reward.id];
   if(!descriptor||!Number.isSafeInteger(reward.quantity)||reward.quantity<1||reward.quantity>descriptor.max_quantity)fail('reward_invalid','Phần thưởng ngoài giới hạn.');
   if(owned(draft,reward,descriptor))fail('already_owned','Bạn đã sở hữu phần thưởng vĩnh viễn; chưa thay đổi gì.');
   grant(draft,reward,descriptor,catalog);
  }
  if(consume){const row=lookup(draft,consume);protect(row);row.count--;if(!row.count)draft.inventory.get(2).rows=draft.inventory.get(2).rows.filter(r=>r!==row);}
  return draft;
 };
 if(intent.kind==='buy'){
  const offer=source.offers.find(o=>o.goodsId===intent.goods_id);
  if(!offer||!offer.available)fail('offer_unknown','Mặt hàng chưa được bán.');
  const pay=offer.payments.find(p=>p.key===intent.payment);
  if(!pay||intent.quantity>offer.maxCount)fail('payment_invalid','Cách trả hoặc số lượng không hợp lệ.');
  const cost=pay.price*intent.quantity,count=pay.quantity*intent.quantity;
  if(!Number.isSafeInteger(cost)||cost<1||cost>MAX||!Number.isSafeInteger(count)||count<1||count>MAX)fail('quantity_invalid','Tổng giá hoặc số lượng vượt giới hạn.');
  const box=source.boxes[offer.itemId];
  if(box?.mode==='random')for(const r of box.main_rewards){const d=source.rewards[r.kind+':'+r.id];if(owned(state,r,d))fail('already_owned','Đã sở hữu phần thưởng chính; không mua thêm hộp này.');}
  let rewards=[{kind:offer.grantKind==='tank'?'tank':'item',id:offer.itemId,quantity:count}];
  if(offer.autoUse){if(box?.mode!=='fixed')fail('offer_unsupported','Hộp dùng ngay chưa hỗ trợ.');rewards=box.fixed_rewards.map(r=>({...r,quantity:r.quantity*count}));}
  const draft=preflight(rewards),index=({1:0,2:1,3:2})[pay.coinType];
  if(index===undefined||draft.wallet.currency[index]<cost)fail('insufficient_funds','Không đủ tiền; chưa mua.');
  draft.wallet.currency[index]-=cost;
  const quote={kind:'buy',profile_id:30000797,policy:'all_or_nothing',goods_id:offer.goodsId,item_id:offer.itemId,
   name:offer.name,quantity:intent.quantity,payment:pay.key,coin_type:pay.coinType,unit_price:pay.price,total_price:cost,rewards:rewards.map(r=>rewardDescriptor(r,catalog))};
  return {quote,values:[{outcome:'purchase',state:draft,rewards:quote.rewards}]};
 }
 const ref=intent.item;if(ref.container!==2)fail('container_blocked','Chỉ mở hộp trong ngăn Vật phẩm.');
 const box=source.boxes[ref.template_id];if(!box)fail('box_unsupported','Hộp chưa được hỗ trợ.');protect(lookup(state,ref));
 const outcomes=box.mode==='fixed'?[['fixed',box.fixed_rewards]]:[...box.main_rewards.map(r=>['main',[r]]),...box.material_rewards.map(r=>['material',[r]])];
 if(box.mode==='random'&&(box.main_percent!==10||box.material_percent!==90))fail('box_config','Tỉ lệ hộp không hợp lệ.');
 const values=outcomes.map(([outcome,rewards])=>({outcome,state:preflight(rewards,ref),rewards:rewards.map(r=>rewardDescriptor(r,catalog))}));
 return {quote:{kind:'open_box',profile_id:30000797,policy:'all_or_nothing',item_id:box.itemId,name:box.name,quantity:1,box:boxView(box,catalog)},values};
}
export function randomIndex(size){
 if(!Number.isInteger(size)||size<1)throw Error('Invalid random pool');const max=Math.floor(0x100000000/size)*size,v=new Uint32Array(1);
 do{crypto.getRandomValues(v);}while(v[0]>=max);return v[0]%size;
}
export function selectShop(plan){
 if(plan.values.length===1)return plan.values[0];
 const outcome=randomIndex(100)<10?'main':'material',pool=plan.values.filter(v=>v.outcome===outcome);
 return pool[randomIndex(pool.length)];
}
