#!/usr/bin/env node
// Fail the build when the Bang Bang release id drifts between manifest,
// installer and manifest generator.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const match = (file, pattern) => (read(file).match(pattern) || [])[1];

const manifest = JSON.parse(read('games/bangbang/html5/cache-manifest.json')).cache;
const values = {
  manifest,
  startup: match('games/bangbang/html5/startup.js', /const cacheName = '([^']+)'/),
  generator: match('scripts/bangbang/build-cache-manifest.cjs', /const cache = '([^']+)'/),
};
if (Object.values(values).some((value) => !/^bangbang-web-v\d+$/.test(value || ''))) {
  console.error('Invalid Bang Bang release id:', values);
  process.exit(1);
}
if (new Set(Object.values(values)).size !== 1) {
  console.error('Bang Bang release id mismatch:', values);
  process.exit(1);
}
console.log('Bang Bang release id consistent:', manifest);
