// Runnable self-check for the PvP engine on the real browser catalogs.
// Run: node games/bangbang/html5/static-server/engine/pvp/pvp-engine.test.js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { M6_PARTS } from '../pve-data.js';
import { createData, normalizeMapDefinition } from '../data.js';
import { D } from '../math.js';
import { decodeCombatPacket } from '../../../combat_protocol.js';
import { decodeScenePacket } from '../../../scene_protocol.js';
import { PvpEngine } from './pvp-engine.js';
import { modeForMap } from './modes.js';
import { createBattleGeometry } from '../../../battle_geometry.js';

// --------------------------------------------------------------- catalogs
const html5 = new URL('../../../', import.meta.url);
const read = (name) => readFile(new URL(name, html5), 'utf8');
const readJson = async (name) => JSON.parse(await read(name));

const m6 = JSON.parse((await Promise.all(M6_PARTS.map((name) => read(name)))).join(''));
const garage = await readJson('m8_garage_catalog.json');
const pk = await readJson('m89_pk_catalog.json');
const modes = await readJson('m810_modes_catalog.json');
const death = await readJson('m811_death_catalog.json');
const worldboss = await readJson('m81330_worldboss_catalog.json');

/** Same merge shape as m89/m810's merge*Catalog: bindings + maps only. */
function merge(assets, catalog) {
  for (const [table, rows] of Object.entries(catalog.bindings || {})) {
    assets[table] = { ...(assets[table] || {}), ...rows };
  }
  for (const [id, map] of Object.entries(catalog.maps || {})) assets.maps[id] = map;
}
merge(m6, pk);
merge(m6, modes);
merge(m6, death);
merge(m6, worldboss);
const data = createData({ garage, assets: m6 });

function lcg(seed) {
  let state = seed >>> 0;
  return {
    next() { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; },
    uniform(low, high) { return low + this.next() * (high - low); },
    gauss(mean, sd) { return mean + sd * Math.sqrt(-2 * Math.log(1 - this.next())); },
    choice(list) { return list[Math.floor(this.next() * list.length)]; },
  };
}

const teams = (camp1, camp2) => ({
  1: camp1.map((tankId) => ({ tankId, tankLevel: 1, human: false })),
  2: camp2.map((tankId) => ({ tankId, tankLevel: 1, human: false })),
});
const ids = (frames) => frames.map((frame) => frame[0]);
const has = (frames, id) => frames.some((frame) => frame[0] === id);
const only = (frames, id) => frames.filter((frame) => frame[0] === id);
const SCENE_IDS = new Set([1550, 1551, 1552, 1554, 1564, 1586]);
const decode = (msgId, body) => (SCENE_IDS.has(msgId)
  ? decodeScenePacket(msgId, body) : decodeCombatPacket(msgId, body));

// -------------------------------------------------------- 1. mode catalog
assert.equal(modeForMap(4).kind, 'kill');
assert.equal(modeForMap(4).killScore, 25);
assert.equal(modeForMap(9).kind, 'occupy');
assert.equal(modeForMap(9).winScore, 1000);
assert.equal(modeForMap(70).kind, 'escort');
assert.equal(modeForMap(12).kind, 'base');
assert.equal(modeForMap(30).kind, 'death');
assert.equal(modeForMap(30).rounds, 2);
assert.equal(modeForMap(40002).kind, 'world_boss');
assert.equal(modes.maps['9'].flags.length, 3);
assert.equal(modes.maps['70'].bombCarts.length, 2);
assert.ok(modes.maps['12'].staticNPCs.some((npc) => npc.base));

// Native map 19 includes 104 object rectangles plus its terrain.
const geometry19 = normalizeMapDefinition(m6.maps['19']);
assert.equal(geometry19.walls.length, 110);
assert.equal(geometry19.movementWalls.length, 179);

// ----------------------------------------------- 2. 5v5 bot deathmatch
const deathmatch = new PvpEngine({
  map: m6.maps['4'], data, rng: lcg(11), sceneId: 904, runId: 'pvp-dm',
  mode: { killScore: 2 },
  teams: teams(
    [10000001, 10000003, 10000019, 10000056, 10000044],
    [10000031, 10000065, 10000034, 10000042, 10000041],
  ),
});
assert.equal(deathmatch.mapId, 4);
assert.equal(deathmatch.modeDef.kind, 'kill');
assert.equal(deathmatch.arena.actors.size >= 10, true);
assert.equal(deathmatch.pk.stats.size, 10);
assert.equal(deathmatch.botIds.size, 10, 'all ten slots are bots');
assert.equal(deathmatch.teams[1].length, 5);
assert.equal(deathmatch.teams[2].length, 5);
assert.equal(deathmatch.player.camp, 1);
assert.deepEqual(deathmatch.player.position,
  deathmatch.arena.geometry.spawn(1, 0));
for (const camp of [1, 2]) {
  for (const actor of deathmatch.teams[camp]) {
    assert.ok(actor.hp.ceil() > 0, `actor ${actor.id} spawned with HP`);
    assert.equal(actor.alive, true);
  }
}

const init = deathmatch.drain();
assert.ok(has(init, 1550), 'S1550 self snapshot');
assert.ok(has(init, 1551), 'S1551 roster');
assert.ok(has(init, 1561), 'S1561 scoreboard stats');
const others = decode(1551, only(init, 1551)[0][1]).actors;
assert.equal(others.length, 9, 'S1551 carries the other nine slots');
const stats = decode(1561, only(init, 1561)[0][1]).actors;
assert.equal(stats.length, 10);
assert.ok(stats.every((row) => row.stats.length === 21));

assert.deepEqual(deathmatch.tick(0), [], 'intro gate');
assert.equal(deathmatch.advance(2950).filter((f) => f[0] === 1564).length, 0,
  'no battle tick before the intro gate');
deathmatch.advance(50);
assert.equal(deathmatch.now, 3000);

const active = deathmatch.advance(7000);
const scenes = only(active, 1564);
assert.ok(scenes.length > 0, 'active sim emits S1564');
let moves = 0, fires = 0, skills = 0;
for (const [, body] of scenes) {
  const decoded = decode(1564, body);
  moves += decoded.moves.length;
  fires += decoded.fires.length;
  skills += decoded.skills.length;
}
assert.ok(moves > 0, 'bots walk toward the enemy');
assert.ok(fires + skills > 0, 'bots cast through real tank kits');
for (const [, body] of scenes) {
  const decoded = decode(1564, body);
  assert.ok(decoded.trailingBytes === 0, 'S1564 body length matches vectors');
}

// Force two credited finishes so the score/result path is deterministic.
// Earlier bot/turret/pickup activity may already have scored; reset only the
// score board, keeping the simulated roster and stats intact.
deathmatch.pk.scores = { 1: 0, 2: 0 };
deathmatch.pk.first_blood = false;
const killer = deathmatch.arena.actors.get(2);
assert.ok(killer && killer.alive);
const killOne = (victimId) => {
  const victim = deathmatch.arena.actors.get(victimId);
  assert.ok(victim && victim.alive);
  return killer.damage(D('9999999'), deathmatch.now,
    { target: victim, school: 'true' })[0];
};
const scoresBefore = { ...deathmatch.pk.scores };
const first = killOne(7);
assert.equal(deathmatch.arena.actors.get(7).alive, false);
assert.equal(deathmatch.pk.scores[1], (scoresBefore[1] || 0) + 1, 'first kill scores camp 1');
const victimStats = deathmatch.pk.stats.get(7);
const killerStats = deathmatch.pk.stats.get(2);
assert.equal(victimStats[0], 1, 'victim death stat');
assert.equal(killerStats[1], 1, 'killer kill stat');
assert.equal(killerStats[6] > 0, true, 'killer damage stat');
assert.ok(has(first, 1566), 'S1566 kill info');
assert.ok(has(first, 1710), 'S1710 camp score');
assert.ok(has(first, 1561), 'S1561 refreshed stats');
const kill = decode(1566, only(first, 1566)[0][1]);
assert.equal(kill.killerId, 2);
assert.equal(kill.victimId, 7);
assert.equal(kill.firstBlood, 1);
assert.equal(deathmatch.finished, false);

const second = killOne(8);
assert.equal(deathmatch.pk.scores[1], (scoresBefore[1] || 0) + 2);
assert.equal(deathmatch.finished, true, 'kill limit ends the match');
assert.equal(deathmatch.pk.winner, 1);
assert.ok(has(second, 1707), 'S1707 scene exit');
assert.ok(has(second, 1708), 'S1708 settlement');
const settlement = decode(1708, only(second, 1708)[0][1]);
assert.equal(settlement.winCamp, 1);
assert.equal(settlement.mapId, 4);
assert.equal(settlement.actors.length, 10);
assert.equal(settlement.redLifeCount, 2);
assert.ok(settlement.victoryMvpId > 0);
assert.ok(settlement.actors.some((row) => row.isWin === 1 && row.camp === 1));
assert.ok(settlement.actors.every((row) => row.stats.length === 21));
assert.deepEqual(deathmatch.advance(500), [], 'finished engine is inert');

// ------------------------------------- 2b. kill -> 5s respawn packets
const respawn = new PvpEngine({
  map: m6.maps['4'], data, rng: lcg(15), sceneId: 905, runId: 'pvp-respawn',
  botsEnabled: false, mode: { introMs: 0 },
  teams: teams([10000001], [10000003]),
});
respawn.drain();
respawn.advance(50);
const downed = respawn.arena.actors.get(2);
const deathFrames = downed.commitHp(D('0'), respawn.now);
respawn.advance(50);
assert.equal(downed.alive, false);
assert.ok(has(deathFrames, 1553), 'S1553 relive delay');
const respawned = respawn.advance(5100);
assert.equal(downed.alive, true, 'bot respawns after 5s');
assert.ok(has(respawned, 1552), 'S1552 tank add on respawn');
assert.ok(downed.hp.ceil() > 0);

// ------------------------------------------------- 3. occupy objective mode
const occupy = new PvpEngine({
  map: m6.maps['9'], data, rng: lcg(21), sceneId: 909, runId: 'pvp-occupy',
  botsEnabled: false,
  teams: teams([10000019], [10000001]),
});
assert.equal(occupy.modeDef.kind, 'occupy');
const occupyInit = occupy.drain();
const flagsInit = decode(1565, only(occupyInit, 1565)[0][1]);
assert.equal(flagsInit.flags.length, 3);
assert.ok(flagsInit.flags.every((flag) => flag.camp === 0));
occupy.advance(3000);
const flag = occupy.mode.flags[0];
const holder = occupy.arena.actors.get(1);
holder.position = [...flag.position];
holder.motion = null;
const enemy = occupy.arena.actors.get(2);
enemy.position = [...occupy.arena.geometry.spawn(2, 0)];
enemy.motion = null;
const capture = occupy.advance(6500);
assert.equal(flag.camp, 1, 'flag captured after capture_ms');
assert.ok(has(capture, 1565), 'S1565 occupy snapshot');
assert.ok(has(capture, 1732), 'S1732 add-score');
const added = decode(1732, only(capture, 1732)[0][1]);
assert.equal(added.camp, 1);
assert.equal(added.index, flag.index);
assert.ok(added.score > 0);
assert.ok(occupy.pk.scores[1] > 0);
const lastFlags = decode(1565, only(capture, 1565).at(-1)[1]).flags;
assert.equal(lastFlags.find((row) => row.index === flag.index).camp, 1);

// -------------------------------------------- 4. death rounds and reset
const deathMode = new PvpEngine({
  map: m6.maps['30'], data, rng: lcg(31), sceneId: 930, runId: 'pvp-death',
  botsEnabled: false,
  teams: teams([10000001], [10000003]),
});
assert.equal(deathMode.modeDef.kind, 'death');
assert.equal(deathMode.pk.round_phase, 'playing');
deathMode.advance(3000);
const loser = deathMode.arena.actors.get(2);
loser.commitHp(D('0'), deathMode.now);
const roundEnd = deathMode.advance(100);
assert.equal(deathMode.pk.round_phase, 'result');
assert.equal(deathMode.pk.scores[1], 1);
assert.ok(has(roundEnd, 1735), 'S1735 round result');
assert.ok(has(roundEnd, 1736), 'S1736 alive counts');
const roundReset = deathMode.advance(5000);
assert.equal(deathMode.pk.round_phase, 'playing');
assert.ok(has(roundReset, 1734), 'S1734 next round');
assert.equal(deathMode.pk.round_number, 2);

// ---------------------------------------------- 4b. base mode map objects
const base = new PvpEngine({
  map: m6.maps['12'], data, rng: lcg(35), sceneId: 912, runId: 'pvp-base',
  mode: { introMs: 0 },
  teams: teams([10000001], [10000003]),
});
assert.equal(base.modeDef.kind, 'base');
assert.equal(base.mode.bases.length, 2, 'both bases instantiated');
assert.ok(base.mode.bases.every((actor) => actor.info.base && actor.alive));
assert.ok(base.mode.turrets.length > 0, 'base turrets instantiated');
const baseInit = base.drain();
assert.ok(only(baseInit, 1556).length >= 4, 'S1556 base/turret objects');
assert.equal(base.mode.winner(base.now), 0, 'equal base HP is a draw');
const baseFight = base.advance(4000);
assert.ok(only(baseFight, 1564).length > 0, 'base bots run the sieging policy');
assert.ok(base.mode.bases.some((actor) => actor.info.base));

// --------------------------------------- 4c. map 19 static turret fires
const turretMap = new PvpEngine({
  map: m6.maps['19'], data, rng: lcg(53), sceneId: 919, runId: 'pvp-turret',
  mode: { introMs: 0 }, teams: teams([10000001], [10000003]),
});
const turret = turretMap.mapObjects.find((o) => o.info.map_turret && o.position[0] === 336);
assert.ok(turret, 'map 19 camp-1 turret instantiated');
const victim = [...turretMap.arena.actors.values()]
  .find((a) => a.camp === 2 && !a.info.npc_template);
assert.ok(victim, 'camp-2 target present');
victim.position = [400, 400]; victim.motion = null;
turret.turret_next_shot_at = 0;
const victimHp = victim.hp.toNumber();
const turretFrames = turretMap.advance(3000);
assert.ok(turret.turret_shot_serial > 0, 'turret fires at an enemy within 480px');
assert.ok(has(turretFrames, 1603), 'S1603 aim turns the turret barrel');
assert.ok(!victim.alive || victim.hp.lt(victimHp), 'turret shot damages the enemy');

// Destroyed map objects stop blocking walking.
const destructible = turretMap.arena.actors.get(((3 << 26) | 211) >>> 0);
assert.ok(destructible, 'map 19 destructible obstacle instantiated');
assert.equal(turretMap.arena.geometry.canWalkTo([480, 372]), false, 'obstacle blocks walking');
for (let i = 0; i < 4; i += 1) destructible.commitHp(D(0), turretMap.now);
assert.equal(destructible.alive, false, 'four hits destroy the obstacle');
assert.equal(turretMap.arena.geometry.canWalkTo([480, 372]), true,
  'destroyed obstacle no longer blocks walking');

// ------------------------------------- 4d. repair box heals and cools down
const repairEngine = new PvpEngine({
  map: m6.maps['4'], data, rng: lcg(61), sceneId: 918, runId: 'pvp-repair',
  mode: { introMs: 0 }, botsEnabled: false, teams: teams([10000001], [10000003]),
});
repairEngine.advance(50);
const repairBox = repairEngine.arena.actors.get(((3 << 26) | 262188) >>> 0);
assert.ok(repairBox && repairBox.repair_box, 'map 4 repair box instantiated');
const repairTank = repairEngine.player;
repairTank.position = [324, 684]; repairTank.motion = null;
repairTank.commitHp(repairTank.maxHp.div(2), repairEngine.now);
const repairHp = repairTank.hp.toNumber();
const repairFrames = repairEngine.advance(5500, 50);
assert.ok(repairFrames.some((frame) => frame[0] === 1558), 'repair applies native buffs');
assert.ok(repairTank.hp.toNumber() > repairHp, 'repair restores HP');
assert.ok(Math.abs(repairTank.hp.toNumber() - repairHp - repairTank.maxHp.toNumber() * .2) < 8,
  'five repair ticks restore 20% max HP');
assert.equal(repairBox.repair, null, 'repair cast finished');
assert.equal(repairTank.hasBuff(10, repairEngine.now), false, 'repair buff removed');
assert.ok(repairTank.repair_ready_at > repairEngine.now, 'repair cooldown armed');
repairEngine.advance(1000, 50);
assert.equal(repairBox.repair, null, 'cooldown blocks an immediate restart');

// ------------------------------------------- 4e. map object drops + pickup
const dropEngine = new PvpEngine({
  map: m6.maps['19'], data, rng: () => 0, sceneId: 923, runId: 'pvp-drop',
  mode: { introMs: 0 }, botsEnabled: false, teams: teams([10000001], [10000003]),
});
dropEngine.advance(50);
const crate = dropEngine.arena.actors.get(((3 << 26) | 211) >>> 0);
for (let i = 0; i < 4; i += 1) crate.commitHp(D(0), dropEngine.now);
assert.equal(dropEngine.pk.drops.size, 1, 'destroyed object drops once');
const drop = [...dropEngine.pk.drops.values()][0];
assert.equal(drop.template, 105, 'deterministic pickup template');
dropEngine.player.position = [...drop.pos]; dropEngine.player.motion = null;
const pickupFrames = dropEngine.advance(100, 50);
assert.equal(dropEngine.pk.drops.size, 0, 'pickup consumed');
assert.deepEqual(dropEngine.player.mapAmmo, { template: 105, remaining: 15 });
assert.equal(dropEngine.player.hasBuff(203, dropEngine.now), true, 'ammo buff applied');
assert.ok(pickupFrames.some((frame) => frame[0] === 1564
  && decode(1564, frame[1]).removedObjects.includes(drop.id)), 'pickup removal packet');
const ammoFrames = dropEngine.player.cast(0,
  dropEngine.player.positionAt(dropEngine.now), [520, 372], 0, dropEngine.now);
assert.equal(dropEngine.player.mapAmmo.remaining, 14, 'basic shot consumes map ammo');
const ammoFires = ammoFrames.filter((frame) => frame[0] === 1564)
  .reduce((count, frame) => count + decode(1564, frame[1]).fires.length, 0);
assert.ok(ammoFires >= 3, '105 ammo launches the scatter pair');
const oldAmmo = pickupFrames.filter(([id]) => id === 1558)
  .map(([id, body]) => decode(id, body)).find(packet => packet.buff.templateId === 203);
const replacementId = dropEngine.arena.newId(4);
dropEngine.pk.drops.set(replacementId, {id: replacementId, template:106, pos:[...drop.pos]});
const replacement = dropEngine.advance(50);
assert.ok(replacement.filter(([id]) => id === 1559).map(([id,body]) => decode(id,body))
  .some(packet => packet.instanceId === oldAmmo.buff.instanceId), 'ammo replacement removes old client buff');
assert.equal(dropEngine.player.hasBuff(203, dropEngine.now), false);
assert.equal(dropEngine.player.hasBuff(204, dropEngine.now), true);

// ------------------------------------- 4f. turret hits and stealth filter
const streakEngine = new PvpEngine({
  map: m6.maps['19'], data, rng: lcg(63), sceneId: 924, runId: 'pvp-streak',
  mode: { introMs: 0 }, teams: teams([10000001], [10000003]),
});
const streakTurret = streakEngine.mapObjects.find((o) => o.info.map_turret && o.position[0] === 336);
const streakTarget = [...streakEngine.arena.actors.values()]
  .find((a) => a.camp === 2 && !a.info.npc_template);
streakTarget.position = [400, 400]; streakTarget.motion = null;
streakTurret.turret_next_shot_at = 0;
streakEngine.advance(1500, 50);
assert.ok(streakTurret.turret_hits >= 1, 'turret hit streak increments');
streakTurret.turret_hits = 4;
streakTurret.onBulletHit({ context: { serial: streakTurret.turret_shot_serial, hit: false } },
  streakTarget, streakEngine.now);
assert.equal(streakTurret.turret_hits, 5, 'hit streak caps at five');
streakTurret.onBulletHit({ context: { serial: streakTurret.turret_shot_serial, hit: false } },
  streakTarget, streakEngine.now);
assert.equal(streakTurret.turret_hits, 5, 'hit streak stays capped');
streakTurret._event(streakEngine.now, 'turret_shot_result',
  [{ serial: streakTurret.turret_shot_serial, hit: false }]);
assert.equal(streakTurret.turret_hits, 0, 'miss resets the streak');

const buffs = data.tables.get('BuffTemplate_table.xml') || [];
const stealthId = Number((buffs.find((row) => String(row.nEffectType) === '26') || {}).nBuffId);
const revealId = Number((buffs.find((row) => String(row.nEffectType) === '32') || {}).nBuffId);
if (stealthId) {
  const stealthEngine = new PvpEngine({
    map: m6.maps['19'], data, rng: lcg(64), sceneId: 925, runId: 'pvp-stealth',
    mode: { introMs: 0 }, teams: teams([10000001], [10000003]),
  });
  const stealthTurret = stealthEngine.mapObjects.find((o) => o.info.map_turret && o.position[0] === 336);
  const hidden = [...stealthEngine.arena.actors.values()]
    .find((a) => a.camp === 2 && !a.info.npc_template);
  hidden.position = [400, 400]; hidden.motion = null;
  hidden._buff(stealthId, stealthEngine.now);
  stealthTurret.turret_next_shot_at = 0;
  stealthEngine.advance(200, 50);
  assert.equal(stealthTurret.turret_shot_serial, 0, 'stealth target is not acquired');
  if (revealId) {
    hidden._buff(revealId, stealthEngine.now);
    stealthTurret.turret_next_shot_at = 0;
    stealthEngine.advance(200, 50);
    assert.ok(stealthTurret.turret_shot_serial > 0, 'reveal buff restores acquisition');
  }
}

// ------------------------------------------------- 5. escort mode install
const escort = new PvpEngine({
  map: m6.maps['70'], data, rng: lcg(41), sceneId: 970, runId: 'pvp-escort',
  botsEnabled: false, mode: { introMs: 0 },
  teams: teams([10000001], [10000003]),
});
assert.equal(escort.modeDef.kind, 'escort');
assert.equal(escort.mode.carts.length, 2);
assert.equal(escort.mode.missing.length, 0);
const escortInit = escort.drain();
assert.ok(only(escortInit, 1556).length >= 2, 'S1556 for both bomber carts');

const cart = escort.mode.carts[0];
cart.commitHp(D(0), escort.now);
assert.equal(cart.alive, false);
assert.ok(cart.respawn_at > escort.now, 'destroyed cart schedules a respawn');
escort.advance(cart.respawn_at - escort.now + 50);
assert.equal(cart.alive, true, 'cart returns after its native respawn delay');
assert.ok(cart.hp.eq(cart.maxHp));
assert.equal(cart.route_index, 1);

// Native map 12 has only live NPC collision, not terrain from image-grid cells.
const base12 = new PvpEngine({
  map: m6.maps['12'], data, rng: lcg(42), sceneId: 912, runId: 'base-spawns',
  botsEnabled: false, teams: teams([10000001], [10000003]),
});
const client12 = createBattleGeometry(m6.maps['12'], m6);
for (const points of [m6.maps['12'].spawns, m6.maps['12'].respawns]) {
  for (const point of Object.values(points).flat()) {
    assert.equal(base12.arena.geometry.canWalkTo(point), true, `server spawn ${point}`);
    assert.equal(client12.canWalk(...point), true, `client spawn ${point}`);
  }
}
const obstacle12 = m6.maps['12'].staticNPCs.find(npc => npc.template === 2010);
assert.equal(base12.arena.geometry.canWalkTo([obstacle12.x, obstacle12.y]), false);
assert.equal(client12.canWalk(obstacle12.x, obstacle12.y), false);
assert.notEqual(base12.arena.geometry.wallContact(
  [obstacle12.x - 100, obstacle12.y], [obstacle12.x + 100, obstacle12.y], 0), null,
'live NPC rectangle blocks wall-based line of sight');

const totemGame = new PvpEngine({ map: m6.maps[18], data, rng: lcg(44),
  botsEnabled: false, teams: teams([10000001], [10000003]) });
assert.equal(totemGame.mode.totems.length, 2);
const totem = totemGame.mode.totems[1];
assert.ok(totem.hp.gt(0));
assert.ok(totem.hasBuff(totem.colorBuff, totemGame.now));
assert.equal(totemGame.mode.goal(totemGame.player).kind, 'totem');
totem.commitHp(D(0), totemGame.now);
assert.equal(totem.alive, false);
assert.equal(totemGame.pk.scores[1], 1, 'destroying enemy totem earns one point');
assert.equal(totem.respawn_at - totemGame.now, 30000);
totemGame.advance(30050);
assert.equal(totem.alive, true);
assert.ok(totem.hp.eq(totem.maxHp));
assert.ok(totem.hasBuff(totem.colorBuff, totemGame.now));

// Native cow/mine-cart escort lifecycle, without bypassing route movement.
for (const mapId of [20, 36]) {
  const game = new PvpEngine({ map: m6.maps[mapId], data, rng: lcg(43),
    botsEnabled: false, teams: teams([10000001], [10000003]) });
  assert.equal(game.mode.cows.length, 4);
  assert.deepEqual(game.mode.missing, []);
  const cow = game.mode.cows.find(actor => actor.route.length && actor.camp === 2);
  const herder = game.teams[1][0];
  herder.position = [...cow.position]; herder.motion = null;
  cow.advance(0);
  assert.equal(cow.cow_speed, 100);
  assert.ok(herder.hasBuff(50313, 0));
  assert.ok(cow.hasBuff(50315, 0));
  herder.position = [0, 0];
  cow.advance(1);
  assert.equal(cow.motion, null);
  assert.equal(herder.hasBuff(50313, 1), false);
  assert.equal(cow.hasBuff(50315, 1), false);
  let now = 2;
  while (cow.alive) {
    herder.position = cow.positionAt(now); herder.motion = null;
    cow.advance(now);
    assert.ok(cow.motion);
    now = cow.motion[3];
    herder.position = [...cow.motion[1]];
    cow.advance(now);
  }
  assert.equal(game.pk.scores[1], 1);
  assert.equal(herder.hasBuff(50313, now), false);
  cow.advance(now + 2999);
  assert.equal(cow.alive, false);
  cow.advance(now + 3000);
  assert.equal(cow.alive, true);
  assert.deepEqual(cow.position, cow.spawn);
}

// City radiation escalates independently of mine collapse; entering safety resets it.
const city = new PvpEngine({ map: m6.maps[40], data, rng: lcg(46),
  botsEnabled: false, teams: teams([10000001], [10000003]) });
city.player.position = [100, 100]; city.player.motion = null;
city.mode.ventDue = Infinity;
city.pk.collapse_at = 100; city.pk.collapse_tick_at = 1100;
const cityHp = city.player.hp;
city.mode.tick(1100);
assert.ok(city.player.hp.eq(cityHp.mul(D('.95'))));
city.mode.tick(2100);
assert.ok(city.player.hp.eq(cityHp.mul(D('.89'))));
city.player.position = city.mode.center();
city.mode.tick(2150);
assert.equal(city.mode.radiation.get(city.player.id), 0);
assert.ok(city.player.hasBuff(10301021, 2150));
assert.equal(city.player.hasBuff(10301022, 2150), false);
city.player.position = [100, 100];
city.mode.tick(3100);
assert.ok(city.player.hp.eq(cityHp.mul(D('.84'))));
// Telegraph -> eruption: 50 initial damage, stun, then 25 per half-second.
city.pk.collapse_at = Infinity;
city.mode.ventDue = 4000;
city.mode.tick(4000);
assert.equal(city.mode.vents.length, 2);
city.player.position = [...city.mode.vents[0].pos];
const ventHp = city.player.hp;
city.mode.tick(6000);
assert.ok(city.player.hp.eq(ventHp.sub(50)));
assert.ok(city.player.hasBuff(10301004, 6000));
city.mode.tick(6500);
assert.ok(city.player.hp.eq(ventHp.sub(75)));
city.mode.tick(11000);
assert.equal(city.mode.vents.length, 0);

const sand = new PvpEngine({ map: m6.maps[170], data, rng: Math.random,
  botsEnabled: false, teams: teams([10000001], [10000003]) });
assert.equal(sand.mode.tornadoes.length, 4);
sand.mode.tick(sand.introUntil);
const wind = sand.mode.tornadoes[0];
assert.equal(wind.alive, true);
assert.equal(sand.mode.tornadoes[1].alive, false);
sand.player.position = wind.positionAt(sand.introUntil + 200); sand.player.motion = null;
const windHp = sand.player.hp;
wind.advance(sand.introUntil + 200);
assert.ok(sand.player.hp.eq(windHp), 'tornado deals no damage');
assert.ok(sand.player.hasBuff(10400196, sand.introUntil + 200));
sand.mode.tick(sand.pk.begin + 60000);
assert.equal(sand.mode.tornadoes[1].alive, true);
// Production RNG is a function, including public vent sampling.
city.rng = Math.random; city.mode.ventDue = 12000;
city.mode.tick(12000);
assert.equal(city.mode.vents.length, 2);

const lightning = new PvpEngine({map:m6.maps[21],data,rng:Math.random,
  botsEnabled:false,teams:teams([10000001],[10000003])});
assert.equal(lightning.mode.totems.length,2);
assert.equal(lightning.mode.electric.length,2);
const energy = lightning.mode.totems[0], electric = lightning.mode.electric[0];
assert.equal(energy.hp.toNumber(),10800);
lightning.arena.geometry.wallContact = () => null;
lightning.arena.waterRects = () => [];
lightning.player.position = [...energy.spawn]; lightning.player.motion = null;
energy.advance(0);
assert.ok(lightning.player.hasBuff(10001321,0));
assert.equal(energy.energyReady,30000);
const enemyTank = lightning.teams[2][0];
enemyTank.position = [electric.spawn[0]+100,electric.spawn[1]]; enemyTank.motion = null;
const electricHp = enemyTank.hp;
assert.ok(electric.advance(0).length);
const pendingElectric = lightning.arena.pending.find(e => e.callback.__owner === electric && e.args?.[0] === 'flight');
assert.ok(pendingElectric);
electric.onBulletHit(pendingElectric.args[1][0],enemyTank,0);
assert.ok(enemyTank.hasBuff(10001141,0));
electric._event(1000,'electric_damage',[enemyTank.id,enemyTank.generation,enemyTank.buffVersions.get(10001141)]);
assert.ok(enemyTank.hp.lt(electricHp));
assert.equal(electric.electricReady,5000);
energy.commitHp(D(0),0);
assert.equal(energy.respawn_at,30000);

// ---------------------------------------- 5b. room roster config (bot_setup)
const room = new PvpEngine({
  map: m6.maps['4'], data, rng: lcg(45), sceneId: 945, runId: 'pvp-room',
  botsEnabled: false, mode: { introMs: 0 },
  bots: [
    { object_id: 1, camp: 1, tank_id: 10000056, tank_level: 5, human: false },
    { object_id: 2, camp: 2, tank_id: 10000031, tank_level: 4 },
  ],
});
assert.equal(room.player.id, 1);
assert.equal(room.player.info.tank_id, 10000056);
assert.equal(room.teams[1].length, 1);
assert.equal(room.teams[2].length, 1);
assert.equal(room.teams[2][0].info.tank_id, 10000031);
assert.equal(room.botIds.size, 2);

// ------------------------------------ 6. world-boss geometry + data guard
const boss = new PvpEngine({
  map: m6.maps['40002'], data, rng: lcg(51), sceneId: 9002, runId: 'pvp-boss',
  botsEnabled: false,
  teams: { 1: [{ tankId: 10000001, tankLevel: 1, human: false }], 2: [] },
});
assert.equal(boss.mapId, 40002);
assert.equal(boss.modeDef.kind, 'world_boss');
assert.equal(boss.modeDef.settlement, false);
assert.deepEqual(boss.player.position, [636, 756]);
assert.ok(boss.mode.missing.length > 0,
  'boss spawn graph/shared HP ledger is a documented server-only gap');
assert.ok(has(boss.drain(), 1550));

console.log('PvP engine self-check OK');
console.log(JSON.stringify({
  modes: [...new Set([1, 4, 7, 9, 10, 12, 14, 17, 18, 19, 20, 21, 30, 34,
    35, 36, 37, 40, 50, 70, 169, 170, 40002].map((id) => modeForMap(id).kind))],
  deathmatch: {
    actors: deathmatch.arena.actors.size,
    sceneFrames: scenes.length,
    moves, fires, skills,
    kills: deathmatch.pk.scores,
    winner: deathmatch.pk.winner,
  },
  occupy: { flags: occupy.mode.flags.length, scores: occupy.pk.scores },
  death: { rounds: deathMode.pk.round_number, scores: deathMode.pk.scores },
  escort: { carts: escort.mode.carts.length },
}));
