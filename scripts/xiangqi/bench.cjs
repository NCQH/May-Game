#!/usr/bin/env node
// Compare the Phase 3 wasm perft against the existing JS engine.
const fs = require('node:fs');
const path = require('node:path');
const xq = require('../../games/co-tuong/game.js');

const depth = Number(process.argv[2] || 4);
(async () => {
  const jsStart = performance.now();
  const jsNodes = xq.perft(xq.startPosition(), depth);
  const jsMs = performance.now() - jsStart;
  const file = path.resolve(__dirname, '../../test-results/xiangqi/xiangqi_core.wasm');
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(file), {});
  const rsStart = performance.now();
  const rsNodes = Number(instance.exports.perft(depth));
  const rsMs = performance.now() - rsStart;
  if (jsNodes !== rsNodes) throw new Error(`node mismatch at depth ${depth}: ${jsNodes} vs ${rsNodes}`);
  const report = {
    depth, nodes: jsNodes,
    js: { ms: jsMs, nps: jsNodes / (jsMs / 1000) },
    wasm: { ms: rsMs, nps: rsNodes / (rsMs / 1000), bytes: fs.statSync(file).size },
    speedup: (jsMs / rsMs),
    at: new Date().toISOString(),
  };
  fs.writeFileSync(path.resolve(__dirname, '../../test-results/xiangqi/bench.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
})().catch((error) => { console.error(error); process.exitCode = 1; });
