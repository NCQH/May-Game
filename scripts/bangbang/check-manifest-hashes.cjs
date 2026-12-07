#!/usr/bin/env node
// Verify every Bang Bang manifest entry against the bytes in the checkout.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const game = path.join(root, 'games/bangbang');
const manifest = JSON.parse(fs.readFileSync(path.join(game, 'html5/cache-manifest.json'), 'utf8'));
const bad = [];
for (const [url, row] of Object.entries(manifest.files || {})) {
  const file = path.join(game, url.slice('/games/bangbang/'.length));
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let count;
    while ((count = fs.readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, count));
  } finally {
    fs.closeSync(fd);
  }
  const size = fs.statSync(file).size;
  if (size !== row.bytes || hash.digest('hex') !== row.sha256) bad.push(url);
}
if (bad.length) {
  console.error(`manifest hash mismatch: ${bad.length}`, bad.slice(0, 10));
  process.exit(1);
}
console.log(`manifest hashes OK: ${Object.keys(manifest.files).length} files (${manifest.cache})`);
