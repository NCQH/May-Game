// Runnable self-check for the account level curve.
// Run: node games/bangbang/html5/static-server/level-progress.test.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addExperience } from './level-progress.js';

const catalog = JSON.parse(readFileSync(new URL('../m83_chrome_catalog.json', import.meta.url)));
assert.equal(catalog.levels['1'].needExp, 350, 'native level 1 curve');

assert.deepEqual(addExperience({ level: 1, exp: 0 }, 0, catalog.levels), { level: 1, exp: 0 });
assert.deepEqual(addExperience({ level: 1, exp: 0 }, 349, catalog.levels), { level: 1, exp: 349 });
assert.deepEqual(addExperience({ level: 1, exp: 0 }, 350, catalog.levels), { level: 2, exp: 0 });
assert.deepEqual(addExperience({ level: 1, exp: 100 }, 300, catalog.levels), { level: 2, exp: 50 });
assert.deepEqual(addExperience({ level: 2, exp: 0 }, 550, catalog.levels), { level: 3, exp: 0 });
assert.deepEqual(addExperience({ level: 40, exp: 99 }, 1000, catalog.levels), { level: 40, exp: 1099 });
assert.deepEqual(addExperience({ level: 0, exp: -4 }, 0, catalog.levels), { level: 1, exp: 0 });
console.log('level-progress self-check OK');
