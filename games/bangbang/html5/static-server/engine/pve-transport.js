// Bounded PvE transport emitters (native server/pve_transport_traps.py port).
import { actorContact, pointAt, rectContact } from './math.js';
import { fireEvent, scene, stopMove } from './protocol.js';

export const RANGE = 600;
export const GLOBAL_COOLDOWN = 3000;
export const TRANSPORT_SOURCES = Object.freeze({
  '501:6': [519, [1740, 1572]], '501:8': [519, [1740, 2052]], '501:16': [520, [996, 1188]],
  '502:54': [520, [804, 1476]], '502:36': [519, [1572, 900]], '502:38': [518, [2052, 516]],
  '502:68': [520, [420, 2052]], '503:8': [520, [900, 1764]], '503:20': [517, [1668, 1356]],
  '503:38': [519, [1500, 900]], '503:40': [520, [1380, 324]],
  '31601:711': [3160116, [843, 430]], '31601:712': [3160113, [442, 650]],
  '31601:713': [3160115, [1356, 765]],
});
export const DIRECTIONS = Object.freeze({
  517: [0, -1], 518: [0, 1], 519: [-1, 0], 520: [1, 0],
  3160113: [0, -1], 3160115: [-1, 0], 3160116: [1, 0],
});
export const LANDINGS = Object.freeze({ '31601:712': [442, 636] });
const TRANSIT_DECOR = {
  '503:8': { 140: [5002, [936, 1728, 960, 1752]] },
  '503:38': { 158: [5002, [1440, 912, 1464, 936]], 161: [5001, [1392, 864, 1416, 888]],
    162: [5001, [1320, 864, 1344, 888]], 163: [5001, [1248, 864, 1272, 888]],
    164: [5001, [1176, 864, 1200, 888]], 165: [5001, [1104, 864, 1128, 888]] },
  '503:40': { 241: [5001, [1776, 336, 1800, 360]], 243: [5001, [1704, 336, 1728, 360]],
    244: [5001, [1632, 336, 1656, 360]], 245: [5001, [1560, 336, 1584, 360]],
    246: [5001, [1488, 336, 1512, 360]] },
};

const n = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const point = (actor, now) => actor.positionAt?.(now) || actor.position || [actor.x, actor.y];
const alive = (actor) => Boolean(actor?.alive ?? (n(actor?.hp, 1) > 0));
const isNpc = (actor) => Boolean(actor?.info?.npc_template);
const sourceKey = (mapId, pointId) => `${mapId}:${pointId}`;

function source(actor, now, { map, enabled = true } = {}) {
  const mapId = n(map?.id ?? actor?.arena?.geometry?.id);
  const key = sourceKey(mapId, actor?.info?.point);
  const spec = TRANSPORT_SOURCES[key];
  if (!enabled || !spec || !alive(actor) || actor.arena?.actors?.get?.(actor.id) !== actor
    || !actor.info?.pve_npc || !actor.info?.pve_trap || !actor.info?.pve_stationary
    || actor.info?.pve_flying || n(actor.camp) !== 0
    || n(actor.info?.npc_template, actor.template) !== spec[0]
    || !same(actor.spawn, spec[1]) || !same(point(actor, now), spec[1])
    || n(actor.shotSkill ?? actor.shot_skill) !== (mapId === 31601 ? 1000134 : 1000055)) return null;
  const rec = (map?.spawns || []).find((r) => n(r.index) === n(actor.info?.pve_rule));
  if (!rec || n(rec.map) !== mapId || n(rec.point) !== n(actor.info.point) || n(rec.camp) !== 0
    || !rec.templates?.map(Number).includes(spec[0]) || !same(rec.position, spec[1])) return null;
  return { key, mapId, origin: spec[1], direction: DIRECTIONS[spec[0]], template: spec[0] };
}
function same(a, b) { return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Number(v) === Number(b[i])); }
function counts(rects) {
  const out = new Map();
  for (const rect of rects || []) { const k = rect.join(','); const e = out.get(k); if (e) e.count++; else out.set(k, { rect, count: 1 }); }
  return out;
}
function subtractCounts(from, minus) {
  const out = counts(from);
  for (const [key, e] of counts(minus)) { const item = out.get(key); if (item) item.count -= e.count; }
  return [...out.values()].filter((e) => e.count > 0).flatMap((e) => Array(e.count).fill(e.rect));
}
function housing(geometry, origin, direction) {
  const terrain = subtractCounts(geometry.movementWalls, geometry._walkObjects || []);
  const axis = direction[0] ? 0 : 1, other = 1 - axis, sign = direction[axis], intervals = [];
  for (const rect of terrain) {
    if (!(rect[other] <= origin[other] && origin[other] <= rect[other + 2])) continue;
    const a = (rect[axis] - origin[axis]) * sign, b = (rect[axis + 2] - origin[axis]) * sign;
    const low = Math.min(a, b), high = Math.max(a, b);
    if (high > 0 && low <= RANGE) intervals.push({ low: Math.max(0, low), high, rect });
  }
  intervals.sort((a, b) => a.low - b.low || a.high - b.high);
  if (!intervals.length || intervals[0].low <= 0 || intervals[0].low > 96) return [];
  const begin = intervals[0].low;
  let end = intervals[0].high;
  const allowed = [];
  for (const span of intervals) {
    if (span.low > end) break;
    end = Math.max(end, span.high); allowed.push(span.rect);
  }
  return end - begin <= 480 ? allowed : [];
}
function blockers(actor, spec) {
  const geometry = actor.arena.geometry;
  const cache = geometry._pveTransportCache;
  if (!cache || cache.walls !== geometry.movementWalls) {
    geometry._pveTransportCache = { walls: geometry.movementWalls, sources: new Map() };
  }
  const current = geometry._pveTransportCache;
  if (!current.sources.has(spec.key)) current.sources.set(spec.key,
    subtractCounts(geometry.movementWalls, housing(geometry, spec.origin, spec.direction)));
  return current.sources.get(spec.key);
}
function transitObjects(actor, spec, map) {
  const geometry = actor.arena.geometry;
  let remaining = subtractCounts(geometry.movementWalls, geometry._walkTerrain || []);
  for (const [instanceText, [template, rect]] of Object.entries(TRANSIT_DECOR[spec.key] || {})) {
    const instance = Number(instanceText), obj = actor.arena.actors.get(((3 << 26) | instance) >>> 0);
    const row = (map?.npcs || []).find((r) => n(r.instance) === instance);
    const center = [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2];
    if (obj && alive(obj) && obj.info?.map_object && n(obj.info.npc_template) === template
      && same(obj.mapRect || obj.map_rect, rect) && same(point(obj), center)
      && !obj.pve_gate && !obj.pve_bomb_only && row && n(row.template) === template
      && n(row.x) === center[0] && n(row.y) === center[1] && !row.pve_gate && !row.pve_scripts) {
      remaining = subtractCounts(remaining, [rect]);
    }
  }
  return remaining;
}
function outside(position, origin, direction) {
  const dx = position[0] - origin[0], dy = position[1] - origin[1];
  const along = dx * direction[0] + dy * direction[1];
  const across = Math.abs(dx * direction[1] - dy * direction[0]);
  return along < 0 || along > RANGE + 36 || across > 36;
}
function eligible(target, now) {
  return alive(target) && !isNpc(target) && !target.isUntargetable?.()
    && !target.portalExitId && !target.portal_exit_id
    && !target.blocked?.('move', now) && !target.ready && !target.channel
    && !(target.motion && target.motion[3] > now && target.motionKind !== 0);
}
function latchState(target) {
  let state = target.pveTransportState;
  if (!state || state.generation !== target.generation) {
    state = { generation: target.generation, portalSafeUntil: 0, emitters: new Map() };
    target.pveTransportState = state;
  }
  return state;
}
function releaseLatch(emitter, target, spec, now) {
  const state = target.pveTransportState, entry = state?.emitters.get(emitter.id);
  if (!state || state.generation !== target.generation || !entry) return;
  if (entry.generation !== emitter.generation) { state.emitters.delete(emitter.id); return; }
  const motion = target.motion;
  if (motion && target.motionKind === 0 && motion[2] > entry.hitAt && !same(motion[0], motion[1])
    && outside(point(target, now), spec.origin, spec.direction)) state.emitters.delete(emitter.id);
}

export function tickEmitter(actor, now, context = {}) {
  const spec = source(actor, now, context);
  if (!spec) return [];
  for (const target of actor.arena.actors.values()) if (alive(target) && !isNpc(target)) releaseLatch(actor, target, spec, now);
  const interval = Math.max(1, Math.trunc(n(actor.stats?.iFireInterv, 1000)));
  if (actor.turretNextShotAt == null) { actor.turretNextShotAt = now + interval; return []; }
  if (now < actor.turretNextShotAt) return [];
  actor.turretNextShotAt = now + interval;
  if (actor.blocked?.('attack', now) || actor.skillSealed?.(0, now)) return [];
  return shot(actor, spec.origin.map((v, i) => v + spec.direction[i] * RANGE), now, context);
}

export function shot(actor, dest, now, context = {}) {
  const spec = source(actor, now, context);
  if (!spec || actor.blocked?.('attack', now) || actor.skillSealed?.(0, now)) return [];
  const end = spec.origin.map((v, i) => v + spec.direction[i] * RANGE);
  if (!same(dest, end)) return [];
  let row;
  try { row = actor.arena.data.tableRow('SkillTemplate_table.xml', { nId: actor.shotSkill ?? actor.shot_skill }); }
  catch { return []; }
  const speed = Math.max(1, Math.round(n(row.get?.('iFlyRange', row.iFlyRange)) * 1000
    / Math.max(1, n(row.get?.('iLifeTime', row.iLifeTime)))));
  const duration = Math.max(1, Math.round(RANGE * 1000 / speed));
  const id = actor._newId(2), flight = {
    pveTransport: true, kind: 'bullet', id, start: spec.origin, end, begin: now,
    previous: now, finish: now + duration, speed, template: actor.shotSkill ?? actor.shot_skill,
    sourceGeneration: actor.generation, generations: new Map([...actor.arena.actors.values()]
      .filter((a) => alive(a) && !isNpc(a) && a.camp !== actor.camp)
      .map((a) => [a.id, a.generation])),
  };
  actor._queue(now + Math.min(20, duration), 'pve_transport', flight);
  return [scene({ fires: [fireEvent(id, actor.id, spec.origin, end, speed, flight.template)] })];
}

function landing(actor, target, spec, now) {
  const geometry = actor.arena.geometry, destination = LANDINGS[spec.key] || spec.origin;
  const water = actor.arena.waterRects(now);
  if (!same(geometry.clampTankPosition(destination), destination) || !geometry.inPlayableRegion(destination)
    || !geometry.canWalkTo(destination) || geometry.wallContact(destination, destination, 35.999) !== null
    || rectContact(destination, destination, water, 35.999) !== null) return null;
  if ([...actor.arena.actors.values()].some((a) => a !== target && a !== actor && alive(a)
    && !a.info?.map_object && !a.isUntargetable?.() && Math.hypot(...point(a, now).map((v, i) => v - destination[i])) < 72)) return null;
  for (const [dx, dy] of [[24, 0], [-24, 0], [0, 24], [0, -24]]) {
    const step = [destination[0] + dx, destination[1] + dy];
    if (geometry.canWalkTo(step) && geometry.wallContact(destination, step, 35.999) === null
      && rectContact(destination, step, water, 35.999) === null) return destination;
  }
  return null;
}
function pull(actor, target, spec, now, context) {
  if (!eligible(target, now) || target.ccImmune?.(now)) return [];
  const state = latchState(target);
  if (now < state.portalSafeUntil || state.emitters.has(actor.id)) return [];
  const dest = landing(actor, target, spec, now), origin = point(target, now), water = actor.arena.waterRects(now);
  if (!dest || same(dest, origin) || outside(origin, spec.origin, spec.direction)
    || rectContact(origin, dest, blockers(actor, spec)) !== null
    || rectContact(origin, dest, transitObjects(actor, spec, context.map), 35.999) !== null
    || rectContact(origin, dest, water, 35.999) !== null) return [];
  target.position = [...dest]; target.motion = null; target.motionKind = 0;
  state.portalSafeUntil = now + GLOBAL_COOLDOWN;
  state.emitters.set(actor.id, { generation: actor.generation, hitAt: now });
  const brain = actor.arena.botBrains?.get?.(target.id);
  if (brain) { brain.path = []; brain.repathAt = 0; }
  return [[1554, stopMove(actor.sceneId, target.id, dest)]];
}

export function flightStep(actor, flight, now, context = {}) {
  const ident = flight.id, spec = source(actor, now, context);
  if (!spec || actor.generation !== flight.sourceGeneration || flight.template !== (actor.shotSkill ?? actor.shot_skill)
    || !same(flight.start, spec.origin)) return [scene({ expiredBullets: [ident] })];
  const duration = Math.max(1, flight.finish - flight.begin);
  const start = pointAt(flight.start, flight.end, (flight.previous - flight.begin) / duration);
  const end = pointAt(flight.start, flight.end, Math.min(1, (now - flight.begin) / duration));
  const wall = [rectContact(start, end, blockers(actor, spec)),
    rectContact(start, end, actor.arena.waterRects(now))].filter((v) => v !== null)
    .reduce((a, b) => Math.min(a, b), Infinity);
  const contacts = [];
  for (const target of actor.arena.actors.values()) {
    if (!alive(target) || isNpc(target) || target.camp === actor.camp
      || flight.generations.get(target.id) !== target.generation || target.isUntargetable?.()
      || outside(point(target, now), spec.origin, spec.direction)) continue;
    const hit = actorContact(start, end, target, flight.previous, now);
    if (hit !== null && (wall === Infinity || hit < wall)) contacts.push([hit, target.id, target]);
  }
  if (contacts.length) {
    const target = contacts.sort((a, b) => a[0] - b[0] || a[1] - b[1])[0][2];
    if (actor.projectileBlocked(target, now)) return [scene({ expiredBullets: [ident] })];
    return pull(actor, target, spec, now, context).concat([scene({ blownBullets: [ident] })]);
  }
  if (wall !== Infinity || now >= flight.finish) return [scene({ expiredBullets: [ident] })];
  flight.previous = now;
  actor._queue(Math.min(now + 20, flight.finish), 'pve_transport', flight);
  return [];
}
