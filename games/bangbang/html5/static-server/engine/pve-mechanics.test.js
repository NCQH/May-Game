// Run: node games/bangbang/html5/static-server/engine/pve-mechanics.test.js
// Production bridge, real actors/geometry/timers; combat/poses arranged, no debugWin.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {D} from './math.js';
import {PUZZLES,FORKLIFT,FORT_ROWS,FORT_HOLD_MS,tickHazards,forkliftTick,bossV1Phase,BOSS_V1,objectDestroyed} from './pve-objectives.js';
const oldFetch=globalThis.fetch;
globalThis.fetch=async url=>new Response(await readFile(new URL(url)));
try {
  const {createPveBattle}=await import('../pve-battle.js');
  const make=async id=>{
    const b=await createPveBattle({mapId:id,now:0});
    b.tick(3050); return b;
  };
  const pose=(e,p)=>{e.player.position=[...p];e.player.motion=null;};
  // Chapter-one map204 script gates are snapshot-only, not actor-backed.
  const gateBattle=await make(204),ge=gateBattle.engine,gc=ge.objectives;
  const zone=ge.map.zones.find(z=>z.fields[0]===9);
  for(const id of [91,92]) {
    const gate=ge.arena.geometry.data.npcs.find(n=>n.instance===id);
    assert.equal(ge.arena.geometry.canWalkTo([gate.x,gate.y]),false,`closed gate ${id}`);
  }
  pose(ge,[zone.fields[1]+36,zone.fields[2]+36]);gc.hooks.tick(ge,ge.now);
  for(const id of [91,92]) {
    const gate=ge.arena.geometry.data.npcs.find(n=>n.instance===id);
    assert.ok(gc.state.removedOnce.has(id));
    assert.equal(ge.arena.geometry.canWalkTo([gate.x,gate.y]),true,`lowered gate ${id} walkable`);
    assert.equal(ge.arena.geometry.canWalkStep([gate.x,gate.y+72],[gate.x,gate.y-72]),true,`cross lowered gate ${id}`);
  }
  const removed=ge.arena.openedMapRects.length;
  gc.hooks.tick(ge,ge.now+50);ge.arena.rebuildGeometry();
  assert.equal(ge.arena.openedMapRects.length,removed,'no duplicate removal');
  // Exercise the same REMOVE handler for every other snapshot-only gate,
  // including gates outside tank bounds where center-walkability is not valid.
  for(const id of [74,97,138]) {
    ge.map.npcs.push({instance:999999,scripts:[[4,id]]});
    objectDestroyed(gc,999999,ge.now);
    ge.map.npcs.pop();
    assert.ok(gc.state.removedOnce.has(id));
    const gate=ge.arena.geometry.data.npcs.find(n=>n.instance===id);
    const rect=gate.rectangle||[gate.x-gate.width/2,gate.y-gate.height/2,gate.x+gate.width/2,gate.y+gate.height/2];
    assert.ok(ge.arena.openedMapRects.some(row=>String(row)===String(rect)),`gate ${id}: native rectangle removed`);
  }
  for (const id of [402,403,406]) {
    const {engine:e}=await make(id),c=e.objectives;
    const switches=id===406?e.map.spawns.filter(r=>r.templates.includes(1416))
      :e.map.spawns.filter(r=>r.templates.includes(416));
    for(const rec of switches){pose(e,rec.position);c.hooks.tick(e,e.now);}
    for(const barrier of e.map.barriers) {
      assert.ok(c.state.openDoors.includes(barrier.point),`${id}: switch opens ${barrier.point}`);
      assert.equal(e.arena.geometry._walkObjects.some(r=>String(r)===String(barrier.rect)),false,`${id}: barrier removed`);
    }
    e.arena.rebuildGeometry();
    for(const barrier of e.map.barriers)assert.equal(e.arena.geometry._walkObjects.some(r=>String(r)===String(barrier.rect)),false);
  }
  const stageBattle=await make(401),se=stageBattle.engine,sc=se.objectives;
  sc.state.spawns=[];sc.state.spawned=[];sc.state.stage=1;
  const stagePackets=sc.hooks.tick(se,se.now);
  assert.equal(sc.state.stage,2);assert.ok(sc.state.removedOnce.has(40));
  assert.ok(stagePackets.some(p=>p[0]===1564),'stage transition forwards removal packet');
  let bombs=0;
  for(const [id,groups] of Object.entries(PUZZLES)) {
    for(const [source,pos,ids] of groups) {
      const b=await make(Number(id)),e=b.engine,c=e.objectives;
      const hazard=c.state.hazards.find(h=>h.source===source&&h.position[0]===pos[0]&&h.position[1]===pos[1]);
      assert.ok(hazard,`${id}: authored bomb ${source}`);
      pose(e,pos); tickHazards(c,e.now);
      assert.equal(hazard.active,true);
      const until=hazard.end;
      pose(e,e.map.spawnPoints[1][0]);
      tickHazards(c,until-1);
      assert.equal(hazard.done,false,'five-second fuse cannot finish early');
      tickHazards(c,until);
      assert.equal(hazard.done,true);
      for(const instance of ids) {
        assert.ok(c.state.objectKills.has(instance));
        const actor=e.arena.actors.get((3<<26)|instance);
        if(actor) assert.equal(actor.alive,false,`${id}: brick ${instance} removed`);
      }
      const count=c.state.removedOnce.size;
      tickHazards(c,until+1000);assert.equal(c.state.removedOnce.size,count,'no duplicate removal');
      bombs++;
    }
  }
  const lift=await make(31202),e=lift.engine,c=e.objectives;
  const bossRecord=e.map.spawns.find(r=>r.templates.includes(3120209));
  e._spawnPoint(bossRecord.point,3120209,e.now);
  const boss=[...e.npcs.values()].find(n=>n.template===3120209);
  boss.commitHp(D(0),e.now);lift.tick(50);
  assert.equal(c.state.localForklift.phase,'capture');
  forkliftTick(c,e.now);
  const vehicle=e.arena.actors.get(c.state.localForklift.vehicle);assert.ok(vehicle);
  pose(e,vehicle.positionAt(e.now));forkliftTick(c,e.now);
  const blocked=e.player.blocked.bind(e.player);
  e.player.blocked=kind=>kind==='move';forkliftTick(c,e.now+1001);
  assert.equal(c.state.localForklift.phase,'capture');assert.equal(c.state.localForklift.capture,null);
  e.player.blocked=blocked;
  const wallContact=e.arena.geometry.wallContact.bind(e.arena.geometry);
  e.arena.geometry.wallContact=()=>0;forkliftTick(c,e.now+1002);
  assert.equal(c.state.localForklift.capture,null,'blocked LOS rejects capture');
  e.arena.geometry.wallContact=wallContact;
  pose(e,vehicle.positionAt(e.now));forkliftTick(c,e.now);
  pose(e,[36,36]);forkliftTick(c,e.now+500);
  assert.equal(c.state.localForklift.capture,null,'leaving capture radius cancels hold');
  pose(e,vehicle.positionAt(e.now));forkliftTick(c,e.now);
  forkliftTick(c,e.now+FORKLIFT.CAPTURE_MS-1);
  assert.equal(c.state.localForklift.phase,'capture');
  forkliftTick(c,e.now+FORKLIFT.CAPTURE_MS);
  assert.equal(c.state.localForklift.phase,'driving');
  pose(e,vehicle.positionAt(e.now));forkliftTick(c,e.now+1100);
  pose(e,FORKLIFT.GOAL);forkliftTick(c,e.now+1200);
  forkliftTick(c,e.now+1200+FORKLIFT.CLEAR_MS);
  assert.equal(c.state.localForklift.phase,'exit');
  for(const id of FORKLIFT.GATE_IDS) assert.ok(c.state.objectKills.has(id));
  pose(e,[FORKLIFT.EXIT[0]+36,FORKLIFT.EXIT[1]+36]);
  forkliftTick(c,e.now+3000);assert.equal(c.state.won,true,'authored forklift exit wins');

  const fort=await make(31403),f=fort.engine,fc=f.objectives;
  for(let index=0;index<FORT_ROWS.length;index++) {
    const y=FORT_ROWS[index][0];pose(f,[500,y]);
    const blocked=f.player.blocked.bind(f.player);
    f.player.blocked=kind=>kind==='attack';fc.hooks.tick(f,f.now+2000);
    assert.equal(fc.state.localFortifications.pending,null);
    assert.equal(fc.state.localFortifications.choices[index],undefined,'blocked attack rejects fortification hold');
    f.player.blocked=blocked;
    fc.hooks.tick(f,f.now);fc.hooks.tick(f,f.now+FORT_HOLD_MS+1);
    const choice=fc.state.localFortifications.choices[index];assert.ok(choice,`fort row ${index}`);
    assert.equal(choice.side,0);assert.equal(choice.template,FORT_ROWS[index][1][0]);
    const count=[...f.npcs.values()].filter(n=>n.info.pve_fortification).length;
    pose(f,[980,y]);fc.hooks.tick(f,f.now+3000);fc.hooks.tick(f,f.now+5000);
    assert.equal(fc.state.localFortifications.choices[index].actor,choice.actor);
    assert.equal([...f.npcs.values()].filter(n=>n.info.pve_fortification).length,count,'opposite side cannot grant a second fortification');
  }
  const final=await make(31602),fe=final.engine,cc=fe.objectives;
  const rec=fe.map.spawns.find(r=>r.templates.includes(3160211));
  fe._spawnPoint(rec.point,3160211,fe.now);
  const eye=[...fe.npcs.values()].find(n=>n.template===3160211);assert.ok(eye);
  assert.ok(eye.hasBuff(15101,fe.now),'final boss native buff enabled');
  assert.equal(eye.shotSkill,BOSS_V1.SKILL,'frozen final boss attack selected');
  for(const [ratio,phase] of [[1,1],[.6,2],[.3,3]]) {
    eye.hp=eye.maxHp.mul(D(String(ratio)));assert.equal(bossV1Phase(eye),phase);
  }
  eye.commitHp(D(0),fe.now);final.tick(50);
  assert.equal(cc.state.won,true,'actual boss death wins final map');
  console.log(`Deep production mechanics: ${bombs} bomb groups, forklift capture/clear/exit, three fort rows, final boss phases/death passed`);
} finally {globalThis.fetch=oldFetch;}
