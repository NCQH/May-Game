const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '../../games/bangbang');
const query = 'm81345-inventory-click-fix-9e251171f0314e86641a';
const cache = 'bangbang-web-v44';
const crypto = require('node:crypto');
const assets = new Set();
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { walk(full); continue; }
    const rel = path.relative(root, full).split(path.sep).join('/');
    if (rel === 'README.md' || rel === 'html5/cache-manifest.json') continue;
    if (rel.startsWith('rez/') && /\.swf$/i.test(rel)) continue;
    if (rel.startsWith('html5/')) {
      const rest = rel.slice(6);
      const url = '/games/bangbang/html5/' + rest;
      assets.add(url);
      if (!rest.includes('/') && /\.(js|css)$/i.test(rest)) assets.add(url + '?v=' + query);
    } else if (rel.startsWith('rez/')) {
      assets.add('/games/bangbang/rez/' + rel.slice(4));
    }
  }
};
walk(root);
const essential = new Set([
  '/games/bangbang/html5/cache-manifest.json',
  '/games/bangbang/html5/index.html',
  '/games/bangbang/html5/shim.js',
  '/games/bangbang/html5/m8_account_catalog.json',
  '/games/bangbang/html5/assets/boot/splash.png',
  '/games/bangbang/html5/assets_m8/loading_hexagon_ed623d6d2167.png',
  '/games/bangbang/html5/assets_m8/loading_selfHexagon_5a055b04cef3.png',
  '/games/bangbang/html5/assets_m8/loading_progressTrack_a8c0dc0f07aa.png',
  '/games/bangbang/html5/assets_m8/loading_progress_7072361e34c4.png',
]);
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'html5/m8_account_catalog.json'), 'utf8'));
for (const row of Object.values(catalog.assets || {})) {
  if (row && typeof row.url === 'string' && row.url.startsWith('/rez/')) {
    essential.add('/games/bangbang/rez/' + row.url.slice(5));
  }
}
for (const url of assets) {
  const name = new URL('http://x' + url).pathname;
  if (name.startsWith('/games/bangbang/html5/') && !name.slice('/games/bangbang/html5/'.length).includes('/') && /\.(js|css)$/.test(name) && /\?v=/.test(url)) essential.add(url);
}
const keep = (url) => assets.has(url) || url.endsWith('cache-manifest.json');
const files = {};
for (const url of [...new Set([...assets].map(url => url.split('?')[0]))].sort()) {
  const file = path.join(root, url.slice('/games/bangbang/'.length));
  const hash = crypto.createHash('sha256'), fd = fs.openSync(file, 'r'), buffer = Buffer.allocUnsafe(1024*1024);
  try { let count; while ((count = fs.readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0,count)); }
  finally { fs.closeSync(fd); }
  files[url] = {sha256:hash.digest('hex'),bytes:fs.statSync(file).size};
}
const payload = {
  cache,
  files,
  version: cache.replace('bangbang-web-', ''),
  essential: [...essential].filter(keep),
  assets: [...assets].sort(),
  bytes: [...new Set([...assets].map((url) => url.split('?')[0]))]
    .reduce((total, url) => total + fs.statSync(path.join(root, url.slice('/games/bangbang/'.length))).size, 0),
};
if (!payload.essential.includes('/games/bangbang/html5/cache-manifest.json')) payload.essential.push('/games/bangbang/html5/cache-manifest.json');
fs.writeFileSync(path.join(root, 'html5/cache-manifest.json'), JSON.stringify(payload, null, 2) + '\n');
console.log('cache manifest', payload.assets.length, 'assets', payload.essential.length, 'essential');
