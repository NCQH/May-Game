const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

(async () => {
  const catalog = await import(pathToFileURL(path.resolve(__dirname, '../assets/js/catalog.js')));
  assert.equal(catalog.normalizeSearch('  Cờ Tướng '), 'co tuong');
  assert.equal(catalog.normalizeSearch('Đỏ'), 'do');
  assert.equal(catalog.normalizeSearch('PvZ  GOTY'), 'pvz goty');

  const data = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../games.json'), 'utf8'));
  const games = Array.isArray(data) ? data : data.games;
  assert.equal(games.length, 12);
  for (const game of games) assert.ok(Array.isArray(game.aliases) && game.aliases.length, `${game.id}: aliases`);
  assert.equal(games.find((game) => game.id === '2048').continueAfterWin, true);

  const chess = games.find((game) => game.id === 'co-tuong');
  assert.equal(catalog.matchesGame(chess, 'co tuong'), true);
  assert.equal(catalog.matchesGame(chess, 'xiangqi'), true);
  assert.equal(catalog.matchesGame(chess, 'xyz'), false);
  assert.equal(catalog.matchesGame(chess, ''), true);
  assert.equal(catalog.matchesGame(games.find((game) => game.id === 'pvz-goty'), 'plants vs zombies'), true);

  const won = { current: { phase: 'won' } };
  assert.equal(catalog.isResumable({ continueAfterWin: true }, won), true);
  assert.equal(catalog.isResumable({}, won), false, 'won is terminal without opt-in');
  assert.equal(catalog.isResumable({}, { current: { phase: 'over' } }), false);
  assert.equal(catalog.isResumable({}, { current: { phase: 'playing' } }), true);
  assert.equal(catalog.isResumable({}, null), false);

  console.log('catalog search/status checks passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
