import assert from 'node:assert/strict';
import { tickEmitter, flightStep, TRANSPORT_SOURCES, LANDINGS } from './pve-transport.js';

const packets = [];
const walls = [];
const arena = {
  actors: new Map(), geometry: {
    id: 31601, movementWalls: walls, _walkObjects: [], _walkTerrain: [],
    clampTankPosition: (p) => [...p], inPlayableRegion: () => true,
    canWalkTo: () => true, wallContact: () => null,
  }, waterRects: () => [], data: { tableRow: () => ({ get: (field) => field === 'iFlyRange' ? 600 : 1000 }) },
  botBrains: new Map(),
};
const map = { id: 31601, spawns: [{ index: 71, map: 31601, point: 711, camp: 0,
  templates: [3160116], position: [843, 430] }], npcs: [] };
const makeActor = (id, position, info = {}) => ({
  id, generation: 1, camp: id === 10 ? 0 : 1, arena, sceneId: 77,
  info: { npc_template: id === 10 ? 3160116 : 0, pve_npc: id === 10, ...info },
  template: 3160116, shotSkill: 1000134, spawn: id === 10 ? [843, 430] : [...position],
  position: [...position], motion: null, motionKind: 0, alive: true, stats: { iFireInterv: '1000' },
  isUntargetable: () => false, blocked: () => false, skillSealed: () => false,
  ccImmune: () => false, projectileBlocked: () => false,
  _newId: () => 1001, _queue: (due, kind, flight) => packets.push({ due, kind, flight }),
  positionAt() { return [...this.position]; },
});
const emitter = makeActor(10, [843, 430], { point: 711, pve_rule: 71,
  pve_trap: true, pve_stationary: true });
const target = makeActor(20, [900, 430]);
arena.actors.set(emitter.id, emitter); arena.actors.set(target.id, target);
assert.deepEqual(tickEmitter(emitter, 0, { map, enabled: true }), []);
const launched = tickEmitter(emitter, 1000, { map, enabled: true });
assert.equal(launched.length, 1);
assert.equal(launched[0][0], 1564);
assert.equal(packets.length, 1);
const flight = packets[0].flight;
assert.equal(flight.template, 1000134);
assert.equal(flight.finish, 2000);
assert.equal(flight.start[0], 843);
assert.equal(flight.end[0], 1443);
const pullFlight = { ...flight, begin: 0, previous: 0, finish: 1000, start: [843, 430],
  end: [1443, 430], generations: new Map([[target.id, target.generation]]) };
const moved = flightStep(emitter, pullFlight, 1000, { map, enabled: true });
assert.deepEqual(target.position, [843, 430]);
assert.equal(target.motion, null);
assert.ok(moved.some((packet) => packet[0] === 1554));
assert.ok(target.pveTransportState);
assert.equal(target.pveTransportState.portalSafeUntil, 4000);
assert.deepEqual(LANDINGS['31601:712'], [442, 636]);
assert.equal(Object.keys(TRANSPORT_SOURCES).length, 14);

console.log('PvE transport parity self-check OK');
