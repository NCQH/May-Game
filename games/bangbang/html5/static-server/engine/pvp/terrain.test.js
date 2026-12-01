// Run: node games/bangbang/html5/static-server/engine/pvp/terrain.test.js
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {normalizeMapDefinition} from '../data.js';
import {BattleMap} from '../arena.js';
import {createBattleGeometry} from '../../../battle_geometry.js';
const root=new URL('../../../../../../',import.meta.url);
const database=new URL('BangBang/BangBang_Offline-main/BangBang_Offline-main/data/bangbang.sqlite3',root).pathname;
const native=existsSync(database)?JSON.parse(execFileSync('python',['-I','-c',`
import sqlite3,json,sys
c=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro',uri=True)
print(json.dumps({i:json.loads(c.execute('select value from settings where name=?',('battle_map_'+str(i),)).fetchone()[0]) for i in [1,30,34,35,40]}))
`,database],{encoding:'utf8'})):null;
const maps={};
for(const file of ['m89_pk_catalog.json','m811_death_catalog.json'])
  Object.assign(maps,JSON.parse(readFileSync(new URL('../../../'+file,import.meta.url))).maps);
const sorted=rects=>rects.map(rect=>JSON.stringify(rect)).sort();
let samples=0;
for(const id of [1,30,34,35,40]) {
  const raw=maps[id], definition=normalizeMapDefinition(raw), source=native?.[id];
  if(source) {
    assert.deepEqual(sorted(definition.walls),sorted(source.walls),`${id}: native bullet/sight rectangle multiset`);
    assert.deepEqual(sorted(definition.movementWalls),sorted(source.movement_walls),`${id}: native movement rectangle multiset`);
  }
  const server=new BattleMap(definition),client=createBattleGeometry(raw,{});
  for(let x=36;x<raw.width;x+=48) for(let y=36;y<raw.height;y+=48) {
    assert.equal(client.canWalk(x,y),server.canWalkTo([x,y]),`${id}: client/server pose ${x},${y}`);
    for(const [dx,dy] of [[24,0],[0,24],[24,24]]) {
      assert.equal(client.canStep({x,y},{x:x+dx,y:y+dy}),server.canWalkStep([x,y],[x+dx,y+dy]),
        `${id}: client/server swept step ${x},${y} -> ${dx},${dy}`);
    }
    samples++;
  }
  for(const points of [raw.spawns,raw.respawns]) for(const point of Object.values(points).flat())
    assert.equal(client.canWalk(...point),server.canWalkTo(point),`${id}: spawn ${point}`);
}
console.log(`Terrain: ${samples} poses and ${samples*3} swept steps match client/server; native SQLite comparison ${native?'passed':'skipped (fixture absent)'}`);
