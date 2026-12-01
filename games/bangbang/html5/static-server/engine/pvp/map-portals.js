// server/map_portals.py: native portal state and safe local landings.
import { Writer } from '../../../protocol.js';
import { encodeS1554 } from '../protocol.js';
import { distance, rectContact } from '../math.js';

export function portalSnapshot(engine) {
  const points = [...engine.portals.values()].sort((a, b) => a.index - b.index);
  const writer = new Writer().u16(points.length);
  for (const point of points) writer.i32(point.index).i32(point.state);
  return [1589, writer.finish()];
}

function eligible(actor, now) {
  return actor.alive && !actor.info.npc_template && !actor.isUntargetable()
    && !actor.portalExitId && !actor.blocked('move', now) && !actor.ready && !actor.channel
    && !(actor.motion && actor.motion[3] > now && actor.motion_kind !== 0);
}

function landing(engine, actor, center, now) {
  const geometry = engine.arena.geometry, candidates = [];
  for (let x = -3; x <= 3; x++) for (let y = -3; y <= 3; y++) {
    if (Math.hypot(x, y) <= 3) candidates.push([center[0] + 24 * x, center[1] + 24 * y]);
  }
  candidates.sort((a, b) => distance(center, a) - distance(center, b) || a[0] - b[0] || a[1] - b[1]);
  const occupied = [...engine.arena.actors.values()].filter(other => other !== actor && other.alive
    && !other.info.map_object && !other.isUntargetable()).map(other => other.positionAt(now));
  return candidates.find(pos => {
    const clamped = geometry.clampTankPosition(pos);
    return clamped[0] === pos[0] && clamped[1] === pos[1]
      && geometry.wallContact(pos, pos, 35.999) === null
      && geometry.wallContact(center, pos) === null
      && rectContact(pos, pos, engine.arena.waterRects(now), 35.999) === null
      && occupied.every(other => distance(pos, other) >= 72);
  });
}

export function tickPortals(engine, now) {
  if (engine.pk.finished || now < engine.introUntil || !engine.portals.size) return [];
  const actors = [...engine.arena.actors.values()].sort((a, b) => a.id - b.id);
  if (engine.mapId === 40) for (const actor of actors) {
    const exit = engine.portals.get(actor.portalExitId);
    if (exit && distance(actor.positionAt(now), exit.position) > exit.radius) actor.portalExitId = null;
  }
  const packets = [], moved = new Set();
  let changed = false;
  for (const portal of engine.portals.values()) {
    if (!portal.destinations.length) continue;
    if (portal.state === 2 && now >= portal.readyAt) { portal.state = 1; changed = true; }
    if (portal.state !== 1) continue;
    for (const actor of actors) {
      if (moved.has(actor.id) || !eligible(actor, now)) continue;
      const pos = actor.positionAt(now);
      if (distance(pos, portal.position) > portal.radius
        || engine.arena.geometry.wallContact(pos, portal.position) !== null
        || rectContact(pos, portal.position, engine.arena.waterRects(now)) !== null) continue;
      const exit = engine.portals.get(portal.destinations[0]);
      if (!exit) continue;
      const dest = landing(engine, actor, exit.position, now);
      if (!dest) continue;
      actor.position = [...dest]; actor.motion = null; actor.motion_kind = 0;
      if (engine.mapId === 40) actor.portalExitId = exit.index;
      const brain = engine.brains.get(actor.id);
      if (brain) { brain.path = []; brain.repathAt = 0; }
      packets.push([1554, encodeS1554(engine.sceneId, actor.id, dest)]);
      moved.add(actor.id); portal.state = 2; portal.readyAt = now + portal.cooldown_ms; changed = true;
      break;
    }
  }
  if (changed) packets.push(portalSnapshot(engine));
  return packets;
}
