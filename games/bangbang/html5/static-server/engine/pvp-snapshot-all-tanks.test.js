// Runnable self-check: every registered PvP tank sends its initial S1550
// cooldown slots (basic/E/Space/passive/R) before the first tick.
// Run: node games/bangbang/html5/static-server/engine/pvp-snapshot-all-tanks.test.js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { M6_PARTS } from './pve-data.js';
import { createData } from './data.js';
import { PvpEngine } from './pvp/pvp-engine.js';
import { decodeScenePacket } from '../../scene_protocol.js';

const html5 = new URL('../../', import.meta.url);
const read = (name) => readFile(new URL(name, html5), 'utf8');
const [m6Text, garageText, f2Text, registry] = await Promise.all([
  Promise.all(M6_PARTS.map(read)).then((parts) => parts.join('')),
  read('m8_garage_catalog.json'),
  read('static-server/engine/tanks/batch-f2-data.json'),
  read('static-server/pve-battle.js'),
]);
const m6 = JSON.parse(m6Text);
const data = createData({ garage: JSON.parse(garageText), assets: m6 });
const f2 = JSON.parse(f2Text);
const baseTable = 'TankBaseTemplate_table.xml';
const known = new Set((data.tables.get(baseTable) || []).map((row) => String(row.nTankId)));
const missingBase = (f2.tankBase || []).filter((row) => !known.has(String(row.nTankId)));
if (missingBase.length) data.addRows(baseTable, missingBase);

const block = registry.slice(registry.indexOf('const TANKS'), registry.indexOf('};', registry.indexOf('const TANKS')) + 2);
const ids = [...block.matchAll(/^\s*(\d+):/gm)].map((match) => Number(match[1]));
assert.equal(ids.length, 91, '91 registered tanks');
let slots = 0;
for (const tankId of ids) {
  const engine = new PvpEngine({
    map: m6.maps['19'], data, sceneId: 1001, charId: 30000797, name: 'Snapshot',
    player: { tankId, tankLevel: 5, human: true, name: 'Snapshot' }, bots: [],
  });
  const self = engine.drain().find(([id]) => id === 1550);
  assert.ok(self, `S1550 for tank ${tankId}`);
  const got = decodeScenePacket(1550, self[1]).skills.map((skill) => skill.skillId);
  for (const slot of [0, 1, 2, 3, 10]) {
    const skillId = engine.player.skillForSlot(slot);
    if (!skillId) continue;
    assert.ok(got.includes(Number(skillId)), `tank ${tankId} slot ${slot} (${skillId})`);
    slots += 1;
  }
}
console.log('pvp-snapshot-all-tanks self-check OK');
console.log(JSON.stringify({ tanks: ids.length, slots }));
