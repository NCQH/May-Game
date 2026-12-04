// Worker-owned economy-v1 quotes/receipts. Persistence stays in worker dispatch.
import {Reader,Writer} from '../protocol.js';
import {encodeFrame} from '../sixcube.js';
import {canonicalEconomyIntent,stableEconomyText} from '../m81332_economy_protocol.js';
import {canonicalShopIntent} from '../m81345_shop_protocol.js';
const MAX=0x7fffffff, utf8=new TextEncoder();
const fail=(code,message,details)=>{throw Object.assign(new Error(message),{code,details});};
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join('|')===keys.sort().join('|');
const hex=bytes=>[...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,'0')).join('');
const serializable=value=>value instanceof Map?Object.fromEntries([...value].map(([k,v])=>[k,serializable(v)]))
 :ArrayBuffer.isView(value)?Array.from(value):Array.isArray(value)?value.map(serializable)
 :value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,serializable(v)])):value;
const hash=async value=>hex(await crypto.subtle.digest('SHA-256',utf8.encode(stableEconomyText(serializable(value)))));
// Detect duplicate object keys before JSON.parse, including escaped equivalents.
function strictJSON(text){
 let i=0;const white=()=>{while(/\s/.test(text[i]||'')&&i<text.length)i++;};
 const string=()=>{const begin=i++;while(i<text.length){if(text[i]==='\\'){i+=2;continue;}if(text[i++]==='"')return JSON.parse(text.slice(begin,i));}throw Error('JSON string');};
 function value(depth=0){if(depth>40)throw Error('JSON depth');white();
  if(text[i]==='{'){i++;white();const keys=new Set();if(text[i]==='}'){i++;return;}
   while(i<text.length){white();if(text[i]!=='"')throw Error('JSON key');const key=string();if(keys.has(key))throw Error('Duplicate JSON key');keys.add(key);white();if(text[i++]!==':')throw Error('JSON colon');value(depth+1);white();const c=text[i++];if(c==='}')return;if(c!==',')throw Error('JSON object');}
  }else if(text[i]==='['){i++;white();if(text[i]===']'){i++;return;}while(i<text.length){value(depth+1);white();const c=text[i++];if(c===']')return;if(c!==',')throw Error('JSON array');}}
  else if(text[i]==='"')string();else{const m=/^(?:null|true|false|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i));if(!m)throw Error('JSON value');i+=m[0].length;}
 }
 value();white();if(i!==text.length)throw Error('JSON trailing');return JSON.parse(text);
}
function decode(payload,shop){
 if(payload.length>32770)fail('request_invalid','Giao dịch vượt giới hạn dữ liệu.');
 const reader=new Reader(payload),text=reader.string();if(reader.remaining)fail('request_invalid','Gói có dữ liệu thừa.');
 const v=strictJSON(text),base=['v','request_id','operation_id','action'];
 if(v.v!==1||!['request_id','operation_id'].every(k=>typeof v[k]==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(v[k]))||!['preview','apply','status'].includes(v.action))fail('request_invalid','Mã giao dịch không hợp lệ.');
 if(!exact(v,[...base,...(v.action==='status'?[]:['intent']),...(v.action==='apply'?['proof']:[])]))fail('request_invalid','Giao dịch có trường không hợp lệ.');
 if(v.action!=='status')v.intent=shop?canonicalShopIntent(v.intent):canonicalEconomyIntent(v.intent);
 return v;
}
function lookup(state,ref){
 const all=[...state.inventory.values()].flatMap(c=>c.rows),row=state.inventory.get(ref.container)?.rows.find(r=>r.uuid===ref.uuid);
 if(!row||all.filter(r=>r.uuid===ref.uuid).length!==1||row.templateId!==ref.template_id||row.count!==ref.count||row.slotNo!==ref.slot_no
  ||state.inventory.get(ref.container).rows.filter(r=>r.slotNo===ref.slot_no).length!==1)fail('target_changed','Vật phẩm đã đổi ô hoặc số lượng. Hãy xem trước lại.');
 return row;
}
function lifeTime(row){
 if(row.lifeTime!==undefined)return row.lifeTime;
 const n=row.wire[0]|row.wire[1]<<8;
 return new DataView(row.wire.buffer,row.wire.byteOffset,row.wire.byteLength).getUint32(2+n+4,true);
}
function protect(row,active='',helper=false){
 if(!Number.isInteger(row.extFlag)||row.extFlag<0||row.extFlag>0xffffffff)fail('item_flags','Cờ vật phẩm không hợp lệ.');
 if(row.extFlag&2)fail('item_locked','Vật phẩm đang khóa bảo vệ.');
 if(row.extFlag&~17)fail('item_protected','Vật phẩm đang được dùng hoặc có trạng thái bảo vệ.');
 if(lifeTime(row)!==0)fail('item_timed','Không hỗ trợ vật phẩm có thời hạn.');
 if(helper&&row.uuid===active)fail('helper_equipped','Tháo trợ thủ chủ chiến trước khi tách.');
}
const remove=(state,container,row,count)=>{row.count-=count;if(!row.count)state.inventory.get(container).rows=state.inventory.get(container).rows.filter(r=>r!==row);};
function quoted(ref,row,catalog,count){return {...ref,quantity:count,name:String(catalog.items[row.templateId]?.szName||row.templateId).slice(0,300),level:row.level,exp:row.exp,upgrade_level:row.upgradeLevel,rank:row.rank};}
function economyPlan(state,intent,catalog){
 const quote={kind:intent.kind,items:[],gold_xu:0,currency:'cash',unit_price:0,policy:'all_or_nothing',profile_id:30000797};
 if(intent.kind!=='feed'){
  quote.unit_price=intent.kind==='sell'?1:10;
  for(const ref of intent.items){const row=lookup(state,ref);protect(row,state.companions.active,intent.kind==='dismantle');
   const item=catalog.items[row.templateId];if(Number(item?.nContType)!==ref.container)fail('container_mismatch','Vật phẩm không khớp ngăn.');
   if(intent.kind==='dismantle'&&(Number(item.nType)!==36||row.count!==1||!catalog.helpers[item.iReuseA]))fail('helper_invalid','Trợ thủ thiếu cấu hình.');
   quote.items.push(quoted(ref,row,catalog,ref.quantity));quote.gold_xu+=ref.quantity*quote.unit_price;remove(state,ref.container,row,ref.quantity);
  }
  if(quote.gold_xu>MAX-state.wallet.currency[0])fail('wallet_overflow','Ví vượt giới hạn.');state.wallet.currency[0]+=quote.gold_xu;
 }else{
  const pet=lookup(state,intent.helper),item=catalog.items[pet.templateId],helper=catalog.helpers[item?.iReuseA];
  if(Number(item?.nType)!==36||Number(item.nContType)!==5||pet.count!==1||!helper)fail('helper_invalid','Trợ thủ không hợp lệ.');
  if(!Number.isInteger(pet.extFlag)||pet.extFlag<0||pet.extFlag>0xffffffff||pet.extFlag&2||pet.extFlag&~49||lifeTime(pet)!==0)fail('helper_protected','Trợ thủ đang khóa hoặc có trạng thái bảo vệ.');
  if(pet.level!==intent.level||pet.exp!==intent.exp)fail('helper_changed','Tiến trình trợ thủ đã thay đổi.');
  const old=pet.level,cap=Number(helper.iLevelLimit),need=Number(catalog.levels[old]);
  if(old>=cap)fail('helper_capped','Trợ thủ đã đạt cấp tối đa.');if(!need)fail('exp_config','Thiếu cấu hình EXP.');
  let gain=0,available=0;const chips=intent.chips.map(ref=>{const row=lookup(state,ref),tpl=catalog.items[row.templateId];protect(row);
   if(Number(tpl?.nType)!==37||Number(tpl.nContType)!==3||Number(tpl.iReuseA)<=0)fail('chip_invalid','Chip EXP không hợp lệ.');gain=Number(tpl.iReuseA);available+=row.count;return {ref,row};});
  const remaining=Math.max(0,need-pet.exp),required=remaining&&gain?Math.ceil(remaining/gain):0;
  if(remaining&&!gain)fail('chip_missing','Chọn chip EXP.');
  if(required>available)fail('chips_insufficient','Không đủ chip để tăng một cấp.',{required_count:required,available_count:available,exp_needed:remaining});
  let exp=pet.exp+required*gain-need;const discard=old+1===cap?exp:0;
  if(exp>MAX)fail('exp_overflow','EXP vượt giới hạn.');
  if((intent.discard_exp||0)!==discard)fail('cap_remainder','Cần xác nhận bỏ EXP dư ở cấp tối đa.',{excess_exp:discard,required_count:required,available_count:available,exp_needed:remaining});
  let left=required;for(const {ref,row}of chips){const take=Math.min(left,row.count);if(take){quote.items.push(quoted(ref,row,catalog,take));remove(state,3,row,take);left-=take;}}
  quote.helper_uuid=pet.uuid;quote.helper_name=String(item.szName||pet.templateId);
  Object.assign(quote,{previous_level:old,current_level:old+1,previous_exp:pet.exp,current_exp:exp-discard,discarded_exp:discard,
   exp_threshold:need,chip_exp:gain,required_count:required,available_count:available,next_exp_threshold:Number(catalog.levels[old+1]||0),cap});
  pet.level++;pet.exp=exp-discard;
 }
 return {state,quote};
}
export class OfflineEconomy {
 async failure(id,payload,error){
  let request={request_id:'',operation_id:'',action:''};
  try{request=decode(payload,id===60008);}catch{}
  const receipt=request.operation_id&&await this.adapter.receipt(id,request.operation_id);
  return encodeFrame(id+1,new Writer().string(JSON.stringify({v:1,profile_id:30000797,
   request_id:request.request_id,operation_id:request.operation_id,action:request.action,ok:false,
   error:{code:'storage_failed',message:'Không lưu được giao dịch. Kiểm tra kết quả trước khi thử lại.',not_committed:!receipt}})).finish());
 }
 constructor(adapter){this.adapter=adapter;this.generation=hex(crypto.getRandomValues(new Uint8Array(16)));this.secret=crypto.subtle.generateKey({name:'HMAC',hash:'SHA-256'},false,['sign']);this.previews=new Map();}
 async sign(value){return hex(await crypto.subtle.sign('HMAC',await this.secret,utf8.encode(stableEconomyText(value))));}
 async handle(id,payload){
  let request={request_id:'',operation_id:'',action:''};const profile_id=30000797;
  const reply=value=>encodeFrame(id+1,new Writer().string(JSON.stringify({v:1,profile_id,...request,intent:undefined,proof:undefined,...value})).finish());
  try{
   request=decode(payload,id===60008);const a=this.adapter,receipt=await a.receipt(id,request.operation_id);
   const intentHash=request.intent&&await hash(request.intent);
   if(receipt){if(intentHash&&receipt.intent_hash!==intentHash)fail('operation_conflict','Mã giao dịch đã được dùng cho thao tác khác.');await a.replay?.(id);return reply({ok:true,status:'committed',receipt});}
   if(request.action==='status')return reply({ok:true,status:'not_committed',receipt:null});
   a.guard();const snapshot=a.snapshot(),revision=await hash(snapshot),catalog=await a.catalog();
   const plan=id===60004?economyPlan(structuredClone(snapshot),request.intent,catalog):await a.shopPlan(structuredClone(snapshot),request.intent,catalog);
   const signed={id,profile_id,operation_id:request.operation_id,intent_hash:intentHash,revision,quote:plan.quote};
   if(request.action==='preview'){
    const expires=Date.now()+120000,proof={generation:this.generation,revision,expires,token:await this.sign({...signed,expires})};
    return reply({ok:true,status:'preview',intent_hash:intentHash,proof,quote:plan.quote});
   }
   const p=request.proof;
   if(!exact(p,['generation','revision','expires','token'])||p.generation!==this.generation||!Number.isSafeInteger(p.expires)||p.expires<Date.now()
    ||p.revision!==revision||p.token!==await this.sign({...signed,expires:p.expires}))fail('preview_stale','Xem trước đã hết hạn hoặc dữ liệu đã đổi; hãy xem trước lại.');
   if(plan.values){const chosen=a.selectShop(plan);plan.state=chosen.state;plan.receipt={outcome:chosen.outcome,rewards:chosen.rewards};}
   const result={operation_id:request.operation_id,profile_id,intent_hash:intentHash,committed_at:Date.now(),quote:plan.quote,...(plan.receipt||{})};
   try { await a.commit(id,plan,result); } catch(error) { error.economyCommit=true;throw error; }
   return reply({ok:true,status:'committed',receipt:result});
  }catch(error){if(error.economyCommit)throw error;return reply({ok:false,error:{code:error.code||'request_invalid',message:error.message||'Giao dịch không hợp lệ.',not_committed:true,...(error.details?{details:error.details}:{})}});}
 }
}
export {fail,lookup,protect};
