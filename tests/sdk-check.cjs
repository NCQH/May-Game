const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const data = new Map();
globalThis.localStorage = {
  getItem: (key) => data.has(key) ? data.get(key) : null,
  setItem: (key, value) => {
    if (globalThis.failWrites) throw new DOMException('quota', 'QuotaExceededError');
    data.set(key, String(value));
  },
};

(async () => {
  const { createStore } = await import(pathToFileURL(path.resolve(__dirname, '../assets/js/game-sdk.js')));
  const store = createStore('demo');
  assert.equal(store.read(), null);
  const saved = store.save({ bestScore: 12 });
  assert.equal(saved.ok, true);
  assert.equal(typeof saved.savedAt, 'number');
  assert.equal(store.read().bestScore, 12);
  assert.equal(store.read().version, 1);

  data.set('may-game:v1:bad', '{broken');
  assert.equal(createStore('bad').read(), null);

  globalThis.failWrites = true;
  let reason = '';
  const quota = createStore('quota', { onError: (value) => { reason = value; } });
  assert.deepEqual(quota.save({ score: 1 }), { ok: false, reason: 'quota' });
  assert.equal(quota.write({ score: 1 }), false);
  assert.equal(reason, 'quota');
  globalThis.failWrites = false;

  console.log('game SDK store checks passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
