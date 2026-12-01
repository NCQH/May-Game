// Run: node games/bangbang/html5/static-server/engine/pve-skills.test.js
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PveNpcActor} from './pve-engine.js';
import {D} from './math.js';
const fetchBefore=globalThis.fetch;
globalThis.fetch=async url=>new Response(await readFile(new URL(url)));
try {
 const {createPveBattle}=await import('../pve-battle.js');
 const {engine:e}=await createPveBattle({mapId:701,now:0});
 const profile=e._profile(2679);
 const make=template=>{
   const npc=new PveNpcActor(e.arena,e.arena.newId(5),{point:1,npc_template:template,pve_npc:true},0,[500,500],
     {profile,stats:{iHp:'1000',iAttack:'100',iEgAtk:'200',iArmor:'0',iEgArmor:'0',iSpeed:'60',iMp:'0'},mapId:701,chapter:4});
   e.arena.actors.set(npc.id,npc);return npc;
 };
 for(const [template,skill] of [[261,304100],[263,363100],[264,301100]])assert.equal(make(template).shotSkill,skill);
 e.arena.geometry.wallContact=()=>null;e.arena.waterRects=()=>[];
 e.player.position=[560,500];e.player.motion=null;
 for(const skill of [1000057,1000060,1000061,50332,1000034,1000062,1000054,1000031,1000032,1000033,1000039,1000056,1000040]){
   const npc=make(2679);npc.shotSkill=skill;
   const packets=npc.fireProjectile({dest:[560,500],targetId:e.player.id},0);
   assert.ok(packets.every(p=>Array.isArray(p)&&Number.isInteger(p[0])&&p[1] instanceof Uint8Array),String(skill));
   if([1000034,1000062].includes(skill))assert.equal(npc.alive,false);
   if(skill===1000054){const event=e.arena.pending.find(p=>p.callback.__owner===npc&&p.args[0]==='pve_signal_blast');assert.ok(event);npc._event(2000,'pve_signal_blast',event.args[1]);}
 }
 for(const skill of [1000010,1000017,1000037,1000065,1000069]) {
   const npc=make(2679);npc.shotSkill=skill;
   const packets=npc.fireProjectile({dest:[560,500],targetId:e.player.id},100);
   assert.equal(packets[0][0],1564);
   const event=e.arena.pending.filter(p=>p.callback.__owner===npc&&p.args[0]==='flight').at(-1);
   const flight=event.args[1][0];assert.ok(flight.pveLob);
   const hits=[];npc.damage=(raw,now,options)=>{hits.push({raw:raw.toNumber(),...options});return [[],true];};
   npc._flight(flight,flight.finish-1);assert.equal(hits.length,0);
   npc._flight(flight,flight.finish);assert.ok(hits.length);
   if(skill===1000065)assert.equal(hits[0].raw,400);
   if([1000065,1000069].includes(skill)) {
     const radiation=e.arena.pending.filter(p=>p.callback.__owner===npc&&p.args[0]==='pve_radiation').at(-1);
     const zone=radiation.args[1][0];hits.length=0;
     npc.radiation(zone,flight.finish+1000);assert.equal(hits.length,1);
     npc.radiation(zone,flight.finish+1000);assert.equal(hits.length,1,'overlap debounce');
     assert.ok(npc.radiation(zone,zone.end).some(p=>p[0]===1564),'zone cleanup');
   }
   e.arena.waterRects=()=>[[500,490,570,510]];hits.length=0;
   npc._flight(flight,flight.finish);assert.equal(hits.length,0,'water expires lob');
   e.arena.waterRects=()=>[];
 }
 const plague=make(2679);plague._buff(10001091,0,null,{duration:-1});
 let ticks=0;plague.damage=()=>{ticks++;return [[],true];};
 plague._event(500,'pve_plague',[plague.generation]);assert.ok(ticks);
 plague.removeBuff(10001091,501);ticks=0;
 plague._event(1000,'pve_plague',[plague.generation]);assert.equal(ticks,0);
 const chain=make(2679),context={hits:[],generation:chain.generation};
 let next=0;chain.chain=()=>{next++;return [];};
 chain.onBulletHit({template:1000120,context},e.player,0);
 assert.equal(context.hits.length,1);
 context.hits=Array(4).fill('other');chain.onBulletHit({template:1001120,context},e.player,0);
 assert.equal(context.hits.length,5);assert.equal(next,0,'five-hop ceiling');
 console.log('NPC skill special dispatch, lob/radiation water/fuse, plague cleanse and chain ceiling passed');
}finally{globalThis.fetch=fetchBefore;}
