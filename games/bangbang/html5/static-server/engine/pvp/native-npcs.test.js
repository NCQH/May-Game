// Run: node games/bangbang/html5/static-server/engine/pvp/native-npcs.test.js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { M6_PARTS } from '../pve-data.js';
import { createData } from '../data.js';
import { D } from '../math.js';
import { decodeScenePacket } from '../../../scene_protocol.js';
import { PvpEngine } from './pvp-engine.js';
import { RoboActor, BaseRobot } from './native-npcs.js';
import { NATIVE_NPCS } from './native-npc-data.js';
import { observe, decide } from './bots.js';

const read = async name => JSON.parse(await readFile(new URL('../../../' + name, import.meta.url), 'utf8'));
const assets = JSON.parse((await Promise.all(M6_PARTS.map(name => readFile(new URL('../../../' + name, import.meta.url), 'utf8')))).join(''));
for (const name of ['m89_pk_catalog.json', 'm810_modes_catalog.json']) {
  const catalog = await read(name);
  for (const [table, rows] of Object.entries(catalog.bindings || {})) assets[table] = { ...assets[table], ...rows };
  Object.assign(assets.maps, catalog.maps);
}
const data = createData({ garage: await read('m8_garage_catalog.json'), assets });
const create = (id, options = {}) => new PvpEngine({ map: assets.maps[id], data,
  teams: { 1: [{ tankId: 10000019, human: true }], 2: [{ tankId: 10000019, human: true }] },
  rng: () => 0.4, botsEnabled: false, ...options });
const actors = (engine, kind) => [...engine.arena.actors.values()].filter(a => a.info[kind]);
const scenes = packets => packets.filter(([id]) => id === 1564).map(([id, body]) => decodeScenePacket(id, body));

for (const id of [1, 19, 35]) {
  const engine = create(id), robos = actors(engine, 'robo');
  assert.equal(robos.length, 2, `map ${id} native Robo count`);
  assert.ok(robos.every(a => !engine.pk.stats.has(a.id)), 'NPCs stay outside player scoreboard');
  const npc = robos.find(a => a.camp === 2);
  assert.equal(npc.hp.toNumber(), id === 1 ? 1494 : 1800);
  assert.equal(npc.stats.iArmor, id === 1 ? '225' : '100');
  assert.equal(npc.stats.iSpeed, id === 1 ? '90' : '60');
  const now = 3000, start = npc.positionAt(now), dest = [start[0] + 100, start[1]];
  assert.equal(scenes(npc.cast(0, start, dest, 1, now)).flatMap(s => s.fires).length, 1);
  assert.equal(npc.cast(0, start, dest, 1, now + 1).length, 0);
  assert.equal(scenes(npc._event(now + 300, 'robo_shot', [npc.generation, dest])).flatMap(s => s.fires).length, 1);
  assert.equal(scenes(npc._event(now + 600, 'robo_shot', [npc.generation, dest])).flatMap(s => s.fires).length, 1);
  npc.damageCredit = [engine.player.id, engine.player.generation];
  npc.commitHp(D(0), now);
  assert.equal(engine.pk.scores[1], 1, 'objective death awards one point');
  assert.equal(engine.pk.stats.get(1)[1], 0, 'objective is not a player kill');
  assert.equal(engine.pk.stats.get(1)[2], 1, 'objective total kill counted');
  assert.equal(npc.respawn_at, now + 30000);
  assert.equal(npc._event(now + 600, 'robo_shot', [npc.generation, dest]).length, 0, 'dead burst cancelled');
  const generation = npc.generation;
  engine.arena.tick(now + 29999); assert.equal(npc.alive, false);
  engine.arena.tick(now + 30000); assert.equal(npc.alive, true);
  assert.equal(npc.generation, generation + 1);
  assert.deepEqual(npc.positionAt(now + 30000), npc.spawn);
  assert.equal(npc.routePoint, npc.info.point);
  const brain = { observations: [], goal: null };
  decide(engine, npc, brain, [], now + 30000);
  assert.ok(brain.goal && npc.routeQueue.length, 'native route graph selected after respawn');
  npc.commitHp(D(0), now + 31000);
  const expected = id === 1 && engine.maya.hunter === 1 ? 5 : 2;
  assert.equal(engine.pk.scores[1], expected, 'repeat objective death plus native Maya quest reward');
  npc.commitHp(D(0), now + 31001);
  assert.equal(engine.pk.scores[1], expected);
}

const mascotEngine = create(17), mascots = actors(mascotEngine, 'mascot');
assert.equal(mascots.length, 2);
const mascot = mascots.find(a => a.camp === 1), player = mascotEngine.player;
assert.equal(mascot.hp.toNumber(), 5000);
assert.ok(mascot.hasBuff(249, 0));
assert.equal(mascot.cast(0, [100, 100], [200, 100], 2, 0).length, 0);
mascotEngine.arena.geometry.wallContact = () => null;
mascotEngine.arena.waterRects = () => [];
mascot.position = [600, 600]; player.position = [700, 600]; player.motion = null;
player.commitHp(player.maxHp.div(2), 100);
const before = player.hp;
mascot._event(10000, 'mascot_heal', [mascot.generation]);
assert.equal(player.hp.toString(), before.add(D(300)).add(player.maxHp.mul(D('.05'))).min(player.maxHp).toString());
player.position = [900, 600];
const farHp = player.hp;
mascot._event(20000, 'mascot_heal', [mascot.generation]);
assert.equal(player.hp.toString(), farHp.toString(), 'heal range enforced');
player.position = [700, 600];
mascotEngine.arena.geometry.wallContact = () => 0.5;
mascot._event(30000, 'mascot_heal', [mascot.generation]);
assert.equal(player.hp.toString(), farHp.toString(), 'walls block heal');
mascotEngine.arena.geometry.wallContact = () => null;
mascotEngine.arena.waterRects = () => [[640, 550, 660, 650]];
mascot._event(30001, 'mascot_heal', [mascot.generation]);
assert.equal(player.hp.toString(), farHp.toString(), 'water blocks heal');
mascot.commitHp(D(0), 31000);
assert.equal(mascotEngine.pk.scores[2], 1);
mascot._respawn(61000, mascot.generation);
assert.ok(mascot.hasBuff(249, 61000));
assert.ok(mascotEngine.arena.pending.some(e => e.args?.[0] === 'mascot_heal' && e.due === 71000));

for (const id of [12, 14, 169]) {
  const engine = create(id);
  assert.equal(NATIVE_NPCS[id].base_waves.length, 0, 'authoritative settings have no waves');
  engine.tick(100000);
  assert.equal(actors(engine, 'base_robot').length, 0, 'do not invent native waves');
}
const base = create(50);
assert.equal(base.pk.base_waves.length, 6);
base.tick(6999); assert.equal(actors(base, 'base_robot').length, 0);
base.tick(7000); assert.equal(actors(base, 'base_robot').length, 4);
base.tick(10000); assert.equal(actors(base, 'base_robot').length, 6);
base.tick(96999); assert.equal(actors(base, 'base_robot').length, 6);
base.tick(97000); assert.equal(actors(base, 'base_robot').length, 10);
base.tick(100000); assert.equal(actors(base, 'base_robot').length, 12);
const robot = actors(base, 'base_robot')[0];
assert.equal(robot.hp.toNumber(), 2598); assert.equal(robot.stats.iAttack, '730.8');
assert.equal(robot.stats.iSpeed, '90'); assert.equal(robot.stats.nFireRange, '650');
const shot = robot.cast(0, [500, 500], [717, 500], 1, 100000);
assert.equal(scenes(shot).flatMap(s => s.fires)[0].speed, 217);
const flight = base.arena.pending.find(e => e.args?.[0] === 'flight' && e.callback.__owner === robot).args[1][0];
assert.deepEqual(flight.end, [717, 500]); assert.equal(flight.finish, 101000);
const victim = base.player; victim.camp = 3 - robot.camp; victim.position = [717, 500]; victim.motion = null;
base.arena.geometry.wallContact = () => null; base.arena.waterRects = () => [];
const damage = []; robot.damage = (raw, now, opts) => { damage.push([raw.toNumber(), opts.target.id]); return [[], null]; };
const explosion = robot._flight(flight, 101000);
assert.ok(explosion.every(packet => Array.isArray(packet) && Number.isInteger(packet[0])
  && packet[1] instanceof Uint8Array), 'explosion returns packet tuples, not a flattened frame');
scenes(explosion); // Decode the actual returned wire, not only damage side effects.
assert.ok(damage.some(([raw, id]) => id === victim.id && raw === 730.8));
victim.info.base = true;
robot._flight(flight, 101000);
assert.ok(damage.some(([raw, id]) => id === victim.id && raw === 1096.2), '150% structure blast');
assert.equal(robot.cast(0, [500, 500], [717, 500], 1, 100001).length, 0, '2400ms robot cooldown');
const dealt = damage.length;
robot.projectileBlocked = () => true;
assert.ok(robot._flight(flight, 101000).length, 'blocked projectile expires');
assert.equal(damage.length, dealt, 'blocked projectile never explodes');
delete victim.info.base;
robot.commitHp(D(0), 100001);
assert.equal(base.pk.scores[3 - robot.camp], 0, 'wave kills do not score');
assert.equal(robot.respawn_at || 0, 0);
assert.ok(!base.arena.pending.some(e => e.callback.__owner === robot && e.args?.[0] === 'respawn'));

// NPC perception is local (not omniscient allied vision); player bots see objectives.
const vision = create(19), npc = actors(vision, 'robo')[0];
vision.arena.geometry.wallContact = () => null;
npc.position = [500, 500]; npc.motion = null;
const enemy = vision.teams[2][0]; enemy.position = [1200, 500]; enemy.motion = null;
const ally = vision.player; ally.position = [1100, 500]; ally.motion = null;
assert.ok(!observe(vision, npc, {}, 0).some(s => s.id === enemy.id));
assert.ok(observe(vision, ally, {}, 0).some(s => s.id === enemy.id));
const enemyNpc = actors(vision, 'robo').find(a => a.camp === 2);
enemyNpc.position = [1000, 500]; enemyNpc.motion = null;
assert.ok(observe(vision, ally, {}, 0).some(s => s.id === enemyNpc.id && s.objective));
const moving = create(35, { botsEnabled: true });
const initial = actors(moving, 'robo').map(a => [...a.spawn]);
moving.advance(6000);
assert.ok(actors(moving, 'robo').some((a, i) => a.positionAt(moving.now).some((v, j) => v !== initial[i][j])), 'native NPCs run through tickBots');
assert.ok(actors(moving, 'robo').every(a => a instanceof RoboActor));
assert.ok(actors(base, 'base_robot').every(a => a instanceof BaseRobot));
// Maya: defender timeout, real nest destruction, dormant IDs and bush groups.
const maya = create(1);
assert.equal(maya.maya.spiders.length,4);
assert.ok(maya.maya.spiders.every(a=>!a.alive));
const defender = 3-maya.maya.hunter;
maya.mode.tick(maya.introUntil);
const {tickMaya} = await import('./maya.js');
tickMaya(maya,maya.maya.due);
assert.equal(maya.pk.scores[defender],3);
tickMaya(maya,maya.maya.due+1);
assert.equal(maya.pk.scores[defender],3,'timeout reward is once only');
const nest = [...maya.arena.actors.values()].find(a=>a.instance===46);
assert.ok(nest);
for(let hit=0;hit<4;hit++) nest.commitHp(D(0),maya.now);
assert.equal(maya.maya.opened.has(1),true);
const awakened=maya.maya.spiders.filter(a=>a.info.point===1&&a.activated);
assert.equal(awakened.length,2);
assert.ok(Math.hypot(awakened[0].position[0]-awakened[1].position[0],awakened[0].position[1]-awakened[1].position[1])>=72);
const spider=awakened[0];
maya.arena.geometry.wallContact=()=>null; maya.arena.waterRects=()=>[];
maya.player.position=[...spider.position]; maya.player.motion=null;
const beforeSpiderHp=maya.player.hp;
spider.cast(0,spider.position,spider.position,maya.player.id,maya.now);
assert.equal(spider.alive,false,'spider explodes and does not respawn');
assert.ok(maya.player.hp.lt(beforeSpiderHp),'spider blast damages nearby tank');
assert.equal(maya.pk.scores[defender],3,'spider deaths do not award kill points');
const {mayaBush,mayaVisible}=await import('../../../maya_visibility.js');
assert.equal(mayaBush([25*24,9*24]),-5);
assert.equal(mayaBush([65*24,41*24]),-6);
assert.equal(mayaVisible([0,0],[25*24,9*24]),false);
assert.equal(mayaVisible([26*24,10*24],[25*24,9*24]),true);

console.log('Native NPC self-check OK: Robo/Maya lifecycle, mascot healing, map50 waves/blasts, native empty waves, delayed local bots');
