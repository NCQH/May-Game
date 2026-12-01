// Run: node games/bangbang/html5/static-server/engine/pve-bridge.test.js
// Exercise production createPveBattle, not a controller configured by the test.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const base=new URL('../../',import.meta.url), originalFetch=globalThis.fetch;
globalThis.fetch=async input=>{
  const url=new URL(input);
  if(url.protocol!=='file:') throw new Error('Unexpected network request '+url);
  const body=await readFile(url);
  return new Response(body,{headers:{'Content-Type':'application/json'}});
};
try {
  const {createPveBattle}=await import('../pve-battle.js');
  for(const id of [211,31202,31403,31602]) {
    const battle=await createPveBattle({mapId:id,now:0});
    const c=battle.engine.objectives;
    assert.equal(c.localMechanics,true);
    assert.equal(c.localBombPuzzles,true);
    assert.equal(c.frozen,true);
    for(let n=0;n<200;n++) battle.tick(50);
    if(id===31202) assert.ok(c.state.localForklift);
    if(id===31403) assert.ok(c.state.localFortifications);
  }
  for(const id of [501,31601]) {
    const {engine:e}=await createPveBattle({mapId:id,now:0});
    const rec=e.map.spawns.find(r=>(id!==501||r.point===16)&&r.templates.some(t=>[1000055,1000134].includes(e._profile(t)?.skill)));
    const template=rec.templates.find(t=>[1000055,1000134].includes(e._profile(t)?.skill));
    e._spawnPoint(rec.point,template,0);
    const npc=[...e.npcs.values()].at(-1);
    assert.equal(npc.alive,true,'negative coefficient scenery is alive');
    assert.equal(npc.hp.toNumber(),1);assert.equal(npc.info.damage_immune,true);
    const {tickEmitter,flightStep,DIRECTIONS}=await import('./pve-transport.js');
    npc.info.pve_rule=rec.index;npc.blocked=()=>false;
    const dir=DIRECTIONS[template];
    e.player.position=npc.spawn.map((v,i)=>v+dir[i]*144);e.player.motion=null;
    const before=[...e.player.position];
    tickEmitter(npc,0,npc.transportContext());tickEmitter(npc,5000,npc.transportContext());
    const event=e.arena.pending.filter(p=>p.callback.__owner===npc&&p.args[0]==='pve_transport').at(-1);
    assert.ok(event);const flight=event.args[1][0];
    for(let now=5020;now<=flight.finish;now+=20)flightStep(npc,flight,now,npc.transportContext());
    assert.notDeepEqual(e.player.position,before,'authored transport moves on real collision geometry');
    assert.equal(e.arena.geometry.canWalkTo(e.player.position),true);
  }
  console.log('Production PvE bridge: mechanics flags, four maps tick 10s, immortal transport emitters passed');
} finally {globalThis.fetch=originalFetch;}
