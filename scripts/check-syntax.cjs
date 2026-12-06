#!/usr/bin/env node
// Syntax-check handwritten JS without keeping a long file list in package.json.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const roots = ['assets/js', 'src', 'scripts', 'tests', 'site-sw.js'];
const games = path.join(root, 'games');
for (const entry of fs.readdirSync(games, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  for (const name of ['game.js', 'ai-worker.js']) {
    const file = path.join(games, entry.name, name);
    if (fs.existsSync(file)) roots.push(path.relative(root, file));
  }
}
const files = [];
const walk = (relative) => {
  const full = path.join(root, relative);
  if (!fs.existsSync(full)) return;
  if (fs.statSync(full).isFile()) {
    if (/\.(c?js)$/.test(full) && !/vendor|\.min\.js/.test(full)) files.push(relative);
    return;
  }
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    if (['node_modules', 'vendor', 'test-results', 'playwright-report'].includes(entry.name)) continue;
    walk(path.join(relative, entry.name));
  }
};
for (const relative of roots) walk(relative);
for (const file of files) execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'inherit' });
console.log(`syntax OK: ${files.length} files`);
