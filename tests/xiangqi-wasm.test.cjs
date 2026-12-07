// Phase 3 POC: raw wasm export, no wasm-bindgen dependency.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const file = path.resolve(__dirname, '../test-results/xiangqi/xiangqi_core.wasm');
  assert.ok(fs.existsSync(file), 'run scripts/xiangqi/build-wasm.sh first');
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(file), {});
  const perft = instance.exports.perft;
  const start = performance.now();
  assert.equal(Number(perft(1)), 44);
  assert.equal(Number(perft(2)), 1920);
  assert.equal(Number(perft(3)), 79666);
  const elapsed = performance.now() - start;
  console.log('xiangqi wasm perft OK', { bytes: fs.statSync(file).size, ms: Math.round(elapsed) });
})().catch((error) => { console.error(error); process.exitCode = 1; });
