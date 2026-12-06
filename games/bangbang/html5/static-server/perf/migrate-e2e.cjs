#!/usr/bin/env node
// Browser E2E for the legacy SQLite -> JS save migration.
// Seeds IndexedDB with a synthetic SQLite save and checks idempotent migration.
const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');
const legacyFixture = require('../migrate/legacy-fixture.cjs');
const { createServer } = require('./serve.cjs');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');

const readProfile = async () => {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open('bangbang-offline', 1);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains('files')) open.result.createObjectStore('files');
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  const get = (key) => new Promise((resolve, reject) => {
    const request = db.transaction('files', 'readonly').objectStore('files').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const out = { 'pve-profile': await get('pve-profile'), 'pve-bag': await get('pve-bag') };
  db.close();
  return out;
};

(async () => {
  const bytes = Buffer.from(await legacyFixture());

  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const dataDir=mkdtempSync(join(tmpdir(),'bangbang-migration-'));
  const browser = await chromium.launchPersistentContext(dataDir, {
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
    page.on('console', (message) => {
      if (message.type() === 'warning') console.error('browser warning:', message.text());
      if (message.type() !== 'error') return;
      if (/fonts\.(googleapis|gstatic)\.com|ERR_NAME_NOT_RESOLVED|favicon\.ico/.test(message.text())) return;
      errors.push('console: ' + message.text());
    });
    // Use the real complete hashed release: pinned workers cannot fetch files
    // omitted by a shortened manifest. Persistent context provides full quota.
    await page.route('**/e2e-fixture.db', (route) => route.fulfill({
      status: 200, contentType: 'application/octet-stream', body: bytes,
    }));
    await page.route('**/e2e-blank', (route) => route.fulfill({
      status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>seed</title>',
    }));

    await page.goto(origin + '/e2e-blank', { waitUntil: 'domcontentloaded' });
    const seeded = await page.evaluate(async () => {
      const data = new Uint8Array(await (await fetch('/e2e-fixture.db')).arrayBuffer());
      const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open('bangbang-offline', 1);
        open.onupgradeneeded = () => {
          if (!open.result.objectStoreNames.contains('files')) open.result.createObjectStore('files');
        };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => resolve(open.result);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').put(data, 'db');
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return data.byteLength;
    });
    assert.equal(seeded, bytes.byteLength, 'legacy DB seeded into IndexedDB');

    await page.goto(origin + '/games/bangbang/html5/index.html', { waitUntil: 'domcontentloaded' });
    const installStart = page.locator('#bb-install-start');
    await Promise.race([
      installStart.waitFor({ state: 'visible', timeout: 180000 }).then(() => installStart.click()).catch(() => {}),
      page.getByRole('button', { name: 'Legacy Player', exact: true }).waitFor({ timeout: 180000 }),
    ]);
    await page.getByRole('button', { name: 'Legacy Player', exact: true }).click({ timeout: 180000 });
    const profile = await page.evaluate(() => window.__bbOffline.ready);
    const migrated = await page.evaluate(readProfile);
    if (profile?.name !== 'Legacy Player') {
      console.error('migration diagnostics', JSON.stringify({
        profile,
        keys: Object.keys(migrated),
        pveProfile: migrated['pve-profile'],
        bag: Array.isArray(migrated['pve-bag']) ? migrated['pve-bag'].length : null,
        name: await page.evaluate(() => localStorage.getItem('bb-character-name')),
        migration: await page.evaluate(() => window.__bbMigration),
        db: await page.evaluate(async () => {
          const db = await new Promise((resolve, reject) => {
            const open = indexedDB.open('bangbang-offline', 1);
            open.onsuccess = () => resolve(open.result);
            open.onerror = () => reject(open.error);
          });
          const tx = db.transaction('files', 'readonly');
          const keys = await new Promise((resolve) => { const req = tx.objectStore('files').getAllKeys(); req.onsuccess = () => resolve(req.result); });
          const legacy = await new Promise((resolve) => { const req = tx.objectStore('files').get('db'); req.onsuccess = () => resolve(req.result?.byteLength || null); });
          db.close();
          return { keys, legacy };
        }),
      }, null, 2));
    }
    assert.equal(profile?.name, 'Legacy Player', 'migrated character reaches the worker');
    assert.equal(migrated['pve-profile']?.legacy_migration?.version, 1, 'profile marked migrated');
    assert.equal(Array.isArray(migrated['pve-bag']), true, 'bag is an array');
    assert.equal(migrated['pve-bag'].length, 3, 'all legacy inventory items migrated');
    assert.equal(await page.evaluate(() => localStorage.getItem('bb-character-name')), 'Legacy Player',
      'character name written to localStorage');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Legacy Player', exact: true }).click({ timeout: 180000 });
    const reloadedProfile = await page.evaluate(() => window.__bbOffline.ready);
    const reloaded = await page.evaluate(readProfile);
    assert.equal(reloadedProfile?.name, 'Legacy Player', 'character survives reload');
    assert.equal(reloaded['pve-profile']?.legacy_migration?.version, 1, 'migration marker survives reload');
    assert.equal(reloaded['pve-bag'].length, 3, 'bag is not duplicated on reload');
    assert.deepEqual(errors, [], 'no page or console errors');

    console.log(JSON.stringify({
      ok: true,
      character: migrated['pve-profile'].name,
      bag: migrated['pve-bag'].length,
      reloadBag: reloaded['pve-bag'].length,
      marker: migrated['pve-profile'].legacy_migration,
    }, null, 2));
  } finally {
    await browser.close();
    server.close();
    rmSync(dataDir,{recursive:true,force:true});
  }
})().catch((error) => {
  console.error(error.stack || error);
  process.exit(1);
});
