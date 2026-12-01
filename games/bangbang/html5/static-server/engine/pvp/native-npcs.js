/* server/robo_actions.py, fastfood_map.py and base_mode.py NPC lifecycle. */
import { TankActions, scenePacket } from '../arena.js';
import { D, distance, pointAt, pyRound, actorContact, rectContact } from '../math.js';
import { encodeS1556 } from '../protocol.js';
import { NATIVE_NPCS } from './native-npc-data.js';

export class RoboActor extends TankActions {
  constructor(arena, definition, kind = 'robo') {
    super(arena, arena.newId(5), { ...definition, npc_template: definition.template,
      [kind]: true, tank_id: 10000019, tank_level: 1, acct_id: 0,
      name: 'Robo', in_room: true }, definition.camp, definition.position);
    this.stats = { ...this.stats, iHp: '1800', iAttack: '187.2', iEgAtk: '187.2',
      iArmor: '100', iEgArmor: '200', iCentesis: '0', iEgCtsis: '0',
      iSpeed: '60', iFireInterv: '2250', nFireRange: '480', iMp: '0' };
    this.shot_skill = 1000006;
    this.shot_interval = 2250;
    this.shot_school = 'energy';
    if (kind === 'chieftain') {
      this.info.robo = true;
      this.info.name = 'Tù Trưởng (1 điểm)';
      Object.assign(this.stats, { iHp: '1494', iAttack: '301.6', iEgAtk: '301.6',
        iArmor: '225', iEgArmor: '225', iSpeed: '90', iFireInterv: '4000' });
      this.shot_skill = 1000041; this.shot_interval = 4000; this.shot_school = 'physical';
    }
    this.hp = this.maxHp = D(this.stats.iHp);
    this.info.hp = this.info.max_hp = this.hp.ceil();
    this.lastSpeed = Number(this.stats.iSpeed);
    this.cooldowns = { 0: 0 };
    this.routePoint = definition.point;
    this.routePrevious = null;
    this.routeQueue = [];
  }
  snapshot(now = this.clock()) {
    const pos = this.positionAt(now);
    return [1556, encodeS1556(this.arena.sceneId, { objectId: this.id,
      templateId: this.info.npc_template, x: pos[0], y: pos[1], hp: this.hp.ceil(),
      camp: this.camp, maxHp: this.maxHp.ceil(), ownerId: 0 })];
  }
  syncSpeed() { return []; }
  cast(slot, start, dest, target, now) {
    if (slot || !this.alive || this.blocked('attack', now) || this.cooldowns[0] > now
      || distance(start, dest) === 0) return [];
    this.cooldowns[0] = now + this.shot_interval;
    const packets = this.shoot(this.shot_skill, start, dest, now, D(100),
      { school: this.shot_school, basic: true });
    for (const offset of [300, 600]) this._queue(now + offset, 'robo_shot', this.generation, [...dest]);
    return packets;
  }
  _event(now, kind, data) {
    if (kind !== 'robo_shot') return super._event(now, kind, data);
    const [generation, dest] = data, start = this.positionAt(now);
    return generation === this.generation && this.alive && !this.blocked('attack', now)
      && distance(start, dest) !== 0 ? this.shoot(this.shot_skill, start, dest, now,
        D(100), { school: this.shot_school, basic: true }) : [];
  }
  commitHp(hp, now, options = {}) {
    const wasAlive = this.alive, packets = super.commitHp(hp, now, options);
    if (wasAlive && !this.alive) packets.push(scenePacket({ removedObjects: [this.id] }));
    return packets;
  }
  _respawn(now, generation) {
    if (this.alive || generation !== this.generation) return [];
    this.generation++;
    this.hp = this.maxHp; this.info.hp = this.hp.ceil(); this.respawn_at = 0;
    this.position = [...this.spawn]; this.motion = null; this.forcedUntil = 0;
    this.damageCredit = null;
    this.routePoint = this.info.point; this.routePrevious = null; this.routeQueue = [];
    this.cooldowns = { 0: now };
    return [this.snapshot(now)];
  }
}

export class MascotActor extends RoboActor {
  constructor(arena, definition) {
    super(arena, definition, 'mascot');
    this.info.name = `Ông Già KFC ${this.camp === 1 ? 'A' : 'B'} (1 điểm)`;
    Object.assign(this.stats, { iHp: '5000', iArmor: '25', iEgArmor: '25', iSpeed: '60',
      iAttack: '135', iEgAtk: '135', iFireInterv: '10000', nFireRange: '216' });
    this.hp = this.maxHp = D(5000); this.info.hp = this.info.max_hp = 5000;
    this.cooldowns = {};
  }
  cast() { return []; }
  syncSpeed(now) { return TankActions.prototype.syncSpeed.call(this, now); }
  onSpawn(now) {
    this._queue(now + 10000, 'mascot_heal', this.generation);
    return this._buff(this.camp === 1 ? 249 : 250, now, null, { duration: -1 });
  }
  _respawn(now, generation) {
    const packets = super._respawn(now, generation);
    if (!packets.length) return [];
    this.cooldowns = {}; this.lastSpeed = 60;
    return packets.concat(this.onSpawn(now));
  }
  _event(now, kind, data) {
    if (kind !== 'mascot_heal') return super._event(now, kind, data);
    if (data[0] !== this.generation || !this.alive || this.arena.pk.finished) return [];
    this._queue(now + 10000, 'mascot_heal', this.generation);
    if (this.blocked('skill', now) || this.skillSealed(1, now)) return [];
    const pos = this.positionAt(now), packets = [];
    for (const target of this.arena.actors.values()) {
      if (target.info.npc_template || target.camp !== this.camp || !target.alive
        || !target.isAreaTargetable() || target.hp.ge(target.maxHp)) continue;
      const dest = target.positionAt(now);
      if (distance(pos, dest) > 216 || this.arena.geometry.wallContact(pos, dest) !== null
        || rectContact(pos, dest, this.arena.waterRects(now)) !== null) continue;
      packets.push(...target.restoreHp(D(300).add(target.maxHp.mul(D('.05'))), now),
        scenePacket({ skills: [this._skillEvent(1000058, pos, dest, target.id)] }));
    }
    return packets;
  }
}

export class BaseRobot extends RoboActor {
  constructor(arena, definition) {
    super(arena, definition, 'base_robot');
    this.info.name = 'Robot Siêu Cấp';
    Object.assign(this.stats, { iHp: '2598', iAttack: '730.8', iEgAtk: '730.8',
      iArmor: '191', iEgArmor: '191', iSpeed: '90', nFireRange: '650', iFireInterv: '2400' });
    this.hp = this.maxHp = D(2598); this.info.hp = this.info.max_hp = 2598;
    this.lastSpeed = 90; this.shot_skill = 1000165;
  }
  _respawn() { return []; }
  cast(slot, start, dest, target, now) {
    if (slot || !this.alive || this.blocked('attack', now) || this.cooldowns[0] > now
      || distance(start, dest) === 0) return [];
    this.cooldowns[0] = now + 2400;
    const speed = 217, duration = Math.max(1, pyRound(distance(start, dest) * 1000 / speed));
    const id = this._newId(2); dest = dest.map(pyRound);
    this._queue(now + Math.min(20, duration), 'flight', { kind: 'bullet', id,
      template: this.shot_skill, start: [...start], end: dest, pos: [...start],
      begin: now, finish: now + duration, previous: now, raw: D('730.8'),
      school: 'physical', basic: true, speed, source_generation: this.generation });
    return [scenePacket({ fires: [{ bulletId: id, ownerId: this.id, start, dest,
      speed, templateId: this.shot_skill }] })];
  }
  _flight(flight, now) {
    const span = flight.finish - flight.begin;
    const start = pointAt(flight.start, flight.end, (flight.previous - flight.begin) / span);
    const end = pointAt(flight.start, flight.end, Math.min(1, (now - flight.begin) / span));
    const targets = [...this.arena.actors.values()].filter(a => a.alive
      && a.camp !== this.camp && !a.isUntargetable());
    const contacts = targets.map(a => [actorContact(start, end, a, flight.previous, now), a])
      .filter(([hit]) => hit !== null).sort((a, b) => a[0] - b[0] || a[1].id - b[1].id);
    const [hit, target] = contacts[0] || [null, null];
    const wall = this.arena.geometry.wallContact(start, end);
    const contact = hit !== null && (wall === null || hit <= wall);
    if (contact && this.projectileBlocked(target, now)) return [scenePacket({ expiredBullets: [flight.id] })];
    if (contact || wall !== null || now >= flight.finish) {
      const pos = pointAt(start, end, contact ? hit : wall !== null ? wall : 1), packets = [];
      for (const victim of targets) {
        if (!victim.isAreaTargetable() || distance(pos, victim.positionAt(now)) > 90) continue;
        const exclude = victim.info.map_object ? [victim.map_rect] : [];
        if (this.arena.geometry.wallContact(pos, victim.positionAt(now), 0, { exclude }) !== null
          || rectContact(pos, victim.positionAt(now), this.arena.waterRects(now)) !== null) continue;
        const raw = flight.raw.mul(D(victim.info.base || victim.info.map_turret ? '1.5' : '1'));
        packets.push(...this.damage(raw, now, { target: victim, school: 'physical', basic: true,
          source_generation: flight.source_generation, attacker_ap: flight.raw })[0]);
      }
      return packets.concat([scenePacket({ blownBullets: [flight.id] })]);
    }
    flight.previous = now; this._queue(Math.min(now + 20, flight.finish), 'flight', flight);
    return [];
  }
}

export function installNativeNpcs(engine) {
  const native = NATIVE_NPCS[engine.mapId] || {};
  const definitions = { ...native, ...engine.rawMap };
  const packets = [];
  const install = actor => {
    engine.arena.actors.set(actor.id, actor);
    engine.botIds.add(actor.id);
    engine._attachHooks(actor);
    packets.push(actor.snapshot(engine.now), ...actor.onSpawn(engine.now));
  };
  for (const definition of definitions.robos || []) install(new RoboActor(engine.arena,
    definition, engine.mapId === 1 ? 'chieftain' : 'robo'));
  for (const definition of definitions.mascots || []) install(new MascotActor(engine.arena, definition));
  engine.pk.base_waves = (definitions.base_waves || []).map(definition => ({ definition,
    wave_due_at: engine.pk.begin + definition.begin_seconds * 1000 }));
  return packets;
}

export function tickNativeWaves(engine, now) {
  const packets = [];
  for (const wave of engine.pk.base_waves) {
    if (now < wave.wave_due_at) continue;
    const actor = new BaseRobot(engine.arena, wave.definition);
    engine.arena.actors.set(actor.id, actor); engine.botIds.add(actor.id); engine._attachHooks(actor);
    packets.push(actor.snapshot(now));
    wave.wave_due_at += wave.definition.interval_seconds * 1000;
  }
  return packets;
}
