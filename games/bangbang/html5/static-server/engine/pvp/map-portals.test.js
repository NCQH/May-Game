// Run: node games/bangbang/html5/static-server/engine/pvp/map-portals.test.js
import assert from 'node:assert/strict';
import { tickPortals, portalSnapshot } from './map-portals.js';
const actor = id => ({ id, alive: true, info: {}, position: [0, 0],
  positionAt() { return this.position; }, isUntargetable: () => false, blocked: () => false });
const player = actor(1), other = actor(2);
other.position = [1000, 1000];
const engine = { mapId: 40, sceneId: 1, introUntil: 0, pk: { finished: false },
  brains: new Map([[1, { path: [[1, 1]], repathAt: 100 }]]),
  portals: new Map([[1, { index: 1, position: [0, 0], radius: 72, destinations: [2], state: 1, cooldown_ms: 1000 }],
    [2, { index: 2, position: [240, 0], radius: 72, destinations: [1], state: 1, cooldown_ms: 1000 }]]),
  arena: { actors: new Map([[1, player], [2, other]]), waterRects: () => [],
    geometry: { clampTankPosition: pos => pos, wallContact: () => null } } };
assert.equal(portalSnapshot(engine)[1].length, 18);
let packets = tickPortals(engine, 0);
assert.deepEqual(player.position, [240, 0]);
assert.equal(player.portalExitId, 2);
assert.deepEqual(packets.map(p => p[0]), [1554, 1589]);
assert.equal(engine.portals.get(1).state, 2);
assert.deepEqual(engine.brains.get(1).path, []);
tickPortals(engine, 1000);
assert.deepEqual(player.position, [240, 0], 'exit latch prevents bounce');
assert.equal(engine.portals.get(1).state, 1);
player.position = [400, 0]; tickPortals(engine, 1001);
assert.equal(player.portalExitId, null);
player.position = [240, 0]; tickPortals(engine, 1002);
assert.deepEqual(player.position, [0, 0]);
player.portalExitId = null; player.position = [240, 0];
engine.portals.get(2).state = 1;
engine.arena.geometry.wallContact = () => 0;
assert.deepEqual(tickPortals(engine, 2000), []);
assert.deepEqual(player.position, [240, 0], 'blocked entrances cannot teleport');
engine.arena.geometry.wallContact = () => null;
other.position = [0, 0]; other.info.npc_template = 1;
engine.portals.get(2).state = 1;
tickPortals(engine, 2001);
assert.ok(Math.hypot(...player.position) >= 72, 'landing avoids occupied tank footprint');
console.log('Portal cooldown, latch, collision, safe landing and wire checks passed');
