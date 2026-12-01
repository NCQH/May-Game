// Run: node games/bangbang/html5/static-server/engine/pve-script.test.js
import assert from 'node:assert/strict';
import { createObjectives, objectDestroyed } from './pve-objectives.js';

for (const chapter of [2, 4, 6, 7, 8, 9]) {
  for (const list of [false, true]) {
    const argument = value => list ? [value] : value;
    let rebuilds = 0;
    const actor = { hp: 100, info: { hp: 100, in_room: true }, motion: {} };
    const engine = {
      now: 0,
      map: { id: 999, chapter, spawns: [{ index: 3, point: 8 }],
        npcs: [{ instance: 1, scripts: [[4, argument(2)], [5, argument(8)]] }] },
      arena: { actors: new Map([[(3 << 26) | 2, actor]]),
        rebuildGeometry() { rebuilds++; } },
    };
    const c = createObjectives(engine);
    c.state.activeRules = [3];
    c.state.spawns = [{ rule: 3 }];
    objectDestroyed(c, 1);
    assert.ok(c.state.objectKills.has(2), `chapter ${chapter}: REMOVE ${list}`);
    assert.equal(actor.hp.toNumber(), 0);
    assert.equal(actor.info.in_room, false);
    assert.equal(rebuilds, 1);
    assert.deepEqual(c.state.activeRules, []);
    assert.deepEqual(c.state.spawns, []);
    if (chapter !== 2) assert.deepEqual(c.state.stoppedRules, [3]);
  }
}
console.log('PvE scalar/list REMOVE and STOP regressions passed');
