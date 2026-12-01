// server/maya_map.py: 90-second quest and dormant mine-spider nests.
import { RoboActor } from './native-npcs.js';
import { D, distance, rectContact } from '../math.js';
import { encodeS1554 } from '../protocol.js';
import { Writer } from '../../../protocol.js';

function notice(text) {
  return [1501, new Writer().u32(0).i32(3996).u16(1).string(text).finish()];
}
class MineSpider extends RoboActor {
  constructor(arena, definition) {
    super(arena, definition);
    Object.assign(this.info, {robo:false,map_spider:true,name:'Nhện mìn'});
    Object.assign(this.stats, {iHp:'138.4',iAttack:'306',iEgAtk:'306',iArmor:'226',iEgArmor:'113',iSpeed:'140',nFireRange:'100',iFireInterv:'1000'});
    this.hp = D(0); this.maxHp = D('138.4'); this.lastSpeed = 140; this.activated = false;
  }
  _respawn() { return []; }
  cast(slot,start,dest,targetId,now) {
    const target = this.arena.actors.get(targetId);
    const clear = pos => this.arena.geometry.wallContact(start,pos) === null
      && rectContact(start,pos,this.arena.waterRects(now)) === null;
    if (slot || !this.alive || this.blocked('attack',now) || !target?.alive
      || target.info.npc_template || target.isUntargetable() || distance(start,target.positionAt(now)) > 100
      || (target.buffTypes(now).has(26) && !target.buffTypes(now).has(32)) || !clear(target.positionAt(now))) return [];
    this.position = [...start]; this.motion = null;
    const packets = [[1554,encodeS1554(this.arena.sceneId,this.id,start)]];
    for (const actor of this.arena.actors.values()) {
      if (actor.info.npc_template || !actor.alive || !actor.isAreaTargetable()
        || distance(start,actor.positionAt(now)) > 144 || !clear(actor.positionAt(now))) continue;
      packets.push(...this.damage(D(500),now,{target:actor,school:'physical'})[0]);
      if (this.arena.pk.finished) return packets;
    }
    return packets.concat(this.commitHp(D(0),now));
  }
}
export function installMaya(engine) {
  if (engine.mapId !== 1) return;
  engine.maya = {hunter:engine.rng() < .5 ? 1 : 2,kills:0,finished:false,announced:false,
    due:engine.introUntil+90000,opened:new Set(),spiders:[]};
  const chief = [...engine.arena.actors.values()].find(actor => actor.info.chieftain);
  for (const [point,position] of [[1,[1284,492]],[3,[876,924]]]) for (let n=0;n<2;n++) {
    const spider = new MineSpider(engine.arena,{template:2104,point,position,camp:0,
      paths:chief.info.paths,logic:chief.info.logic});
    engine.arena.actors.set(spider.id,spider); engine.botIds.add(spider.id);
    engine.maya.spiders.push(spider);
  }
}
function reward(engine,camp,now) {
  if (engine.maya.finished) return [];
  engine.maya.finished = true; engine.maya.winner = camp;
  const packets = engine.addScore(camp,3,now);
  packets.push(notice(`Phe ${camp===1?'xanh':'đỏ'} hoàn thành thử thách Tù Trưởng: +3 điểm!`));
  if (engine.pk.scores[camp] >= 25) packets.push(...engine._finish(true,now));
  return packets;
}
export function mayaDeath(engine,victim,now) {
  const quest = engine.maya;
  if (!quest || quest.finished || !victim.info.chieftain) return [];
  if (now > quest.due) return reward(engine,3-quest.hunter,now);
  if (victim.camp === quest.hunter) return [];
  return ++quest.kills >= 2 ? reward(engine,quest.hunter,now) : [];
}
export function openMayaNest(engine,point,now) {
  if (!engine.maya || engine.pk.finished) return [];
  engine.maya.opened.add(point);
  const arena=engine.arena, packets=[], occupied=[...arena.actors.values()]
    .filter(a=>a.alive&&!a.info.map_object).map(a=>a.positionAt(now));
  for (const spider of engine.maya.spiders.filter(a=>a.info.point===point&&!a.activated)) {
    const center=spider.info.position, choices=[];
    for(let x=-6;x<=6;x++) for(let y=-6;y<=6;y++) choices.push([center[0]+24*x,center[1]+24*y]);
    choices.sort((a,b)=>distance(center,a)-distance(center,b)||a[0]-b[0]||a[1]-b[1]);
    const pos=choices.find(p=>arena.geometry.canWalkTo(p)&&arena.geometry.wallContact(p,p,35.999)===null
      &&rectContact(p,p,arena.waterRects(now),36)===null&&occupied.every(q=>distance(p,q)>=72));
    if(!pos) continue;
    spider.activated=true; spider.hp=spider.maxHp; spider.info.hp=spider.hp.ceil();
    spider.position=spider.spawn=[...pos]; occupied.push(pos); packets.push(spider.snapshot(now));
  }
  return packets;
}
export function tickMaya(engine,now) {
  const q=engine.maya;
  if(!q||engine.pk.finished||now<engine.introUntil) return [];
  const packets=[];
  for(const actor of engine.arena.actors.values()) {
    if(actor.info.npc_template||!actor.alive) continue;
    for(const buff of [10400231,10400232,10400233]) {
      if(!actor.hasBuff(buff,now)) packets.push(...actor._buff(buff,now,null,{duration:-1,stacks:1}));
    }
  }
  for(const point of q.opened) packets.push(...openMayaNest(engine,point,now));
  if(!q.announced) { q.announced=true; packets.push(notice(`Thử thách 90s: phe ${q.hunter===1?'xanh':'đỏ'} hạ 2 Tù Trưởng địch; phe kia bảo vệ. Bên hoàn thành +3 điểm.`)); }
  if(!q.finished&&now>=q.due) packets.push(...reward(engine,3-q.hunter,now));
  return packets;
}
export function mayaGoal(engine,actor,seen,now) {
  const q=engine.maya;
  if(!q||q.finished||actor.id%3!==0) return null;
  const hunting=actor.camp===q.hunter;
  const chief=[...engine.arena.actors.values()].find(a=>a.info.chieftain&&a.camp===(hunting?3-actor.camp:actor.camp));
  if(!chief) return null;
  const observation=seen.find(s=>s.id===chief.id);
  return {kind:'maya_quest',dest:hunting?(observation?.pos||chief.spawn):(chief.alive?chief.positionAt(now):chief.spawn)};
}
