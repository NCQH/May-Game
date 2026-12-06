#!/usr/bin/env node
/*
 * Phase 0 baseline harness. Deterministic page/scene metrics; no production
 * debug API. Run: node scripts/bench/run.cjs [--scenario all|home|mini|bangbang]
 * [--samples N] [--duration-ms 3000] [--out test-results/bench]
 */
const { chromium } = require('@playwright/test');
const { spawn, execSync } = require('node:child_process');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : fallback;
};
const scenario = flag('--scenario', 'all');
const samples = Math.max(1, Number(flag('--samples', '3')) | 0);
const durationMs = Math.max(500, Number(flag('--duration-ms', '3000')) | 0);
const outDir = resolve(flag('--out', 'test-results/bench'));
const port = Number(flag('--port', '18086')) | 0;
const base = `http://127.0.0.1:${port}`;
const root = resolve(__dirname, '../..');

function env() {
  let edge = 'missing';
  try { edge = execSync('/usr/bin/microsoft-edge --version', { encoding: 'utf8' }).trim(); } catch {}
  let commit = 'unknown';
  try { commit = execSync('git rev-parse HEAD', { cwd: root, encoding: 'utf8' }).trim(); } catch {}
  return { node: process.version, platform: `${process.platform} ${process.arch}`, edge, commit,
    viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1, headless: true,
    durationMs, samples, startedAt: new Date().toISOString() };
}

function startServer() {
  return new Promise((resolveStart, reject) => {
    const child = spawn(process.execPath, [join(root, 'scripts/bangbang/serve.cjs')], {
      cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const onData = (chunk) => {
      output += chunk;
      if (output.includes('18086') || output.includes('listen')) resolveStart(child);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => reject(new Error(`serve.cjs exited ${code}: ${output}`)));
    setTimeout(() => reject(new Error('serve.cjs did not start')), 10000).unref();
  });
}

async function samplePage(page, duration) {
  return page.evaluate(async ({ duration }) => {
    const frames = [];
    let last;
    const end = performance.now() + duration;
    await new Promise((done) => {
      const tick = (now) => {
        if (last !== undefined) frames.push(now - last);
        last = now;
        if (now >= end) done(); else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const sorted = [...frames].sort((a, b) => a - b);
    const pick = (q) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null;
    const nav = performance.getEntriesByType('navigation')[0] || {};
    const paint = performance.getEntriesByType('paint');
    const resources = performance.getEntriesByType('resource');
    const transfer = resources.reduce((n, r) => n + (r.transferSize || 0), 0);
    return {
      frames: frames.length,
      frameMs: { p50: pick(0.5), p95: pick(0.95), p99: pick(0.99), max: sorted[sorted.length - 1] || null },
      over20ms: frames.filter((ms) => ms > 20).length,
      domNodes: document.getElementsByTagName('*').length,
      heapBytes: performance.memory ? performance.memory.usedJSHeapSize : null,
      longTasks: (window.__bench.longTasks || []).map((e) => Math.round(e.duration)),
      navigation: {
        domContentLoadedMs: nav.domContentLoadedEventEnd || null,
        loadMs: nav.loadEventEnd || null,
        transferSize: nav.transferSize || null,
      },
      paint: Object.fromEntries(paint.map((e) => [e.name, Math.round(e.startTime)])),
      resources: { count: resources.length, transferBytes: transfer },
    };
  }, { duration });
}

async function runPage(browser, name, url, ready, duration, dataDir) {
  const context = await browser.newContext({
    viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1, serviceWorkers: 'allow',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => {
    window.__bench = { longTasks: [] };
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) window.__bench.longTasks.push({ duration: e.duration });
      }).observe({ type: 'longtask', buffered: true });
    } catch {}
  });
  const started = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await ready(page);
  const readyMs = Date.now() - started;
  const metrics = await samplePage(page, duration);
  const shot = join(dataDir, `${name}.png`);
  await page.screenshot({ path: shot });
  await context.close();
  return { scenario: name, url, readyMs, screenshot: shot, errors, ...metrics };
}

async function runBangbang(browser, duration, dataDir) {
  const profile = mkdtempSync(join(tmpdir(), 'bench-bb-'));
  const context = await chromium.launchPersistentContext(profile, {
    headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => {
    window.__bench = { longTasks: [] };
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) window.__bench.longTasks.push({ duration: e.duration });
      }).observe({ type: 'longtask', buffered: true });
    } catch {}
  });
  const coldStart = Date.now();
  await page.goto(`${base}/games/bangbang/html5/?debug=1`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.locator('#bb-create').waitFor({ state: 'visible', timeout: 180000 });
  const coldMs = Date.now() - coldStart;
  const cold = await samplePage(page, duration);
  const coldShot = join(dataDir, 'bangbang-cold.png');
  await page.screenshot({ path: coldShot });
  const assets = await page.evaluate(async () => {
    const keys = await caches.keys();
    for (const key of keys) {
      const cache = await caches.open(key);
      const entries = await cache.keys();
      if (entries.length > 1000) return { cache: key, entries: entries.length };
    }
    return { cache: null, entries: 0 };
  });
  // Offline warm reload: the install gate must open from cache.
  await context.setOffline(true);
  const warmStart = Date.now();
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.locator('#bb-create').waitFor({ state: 'visible', timeout: 120000 });
  const warmMs = Date.now() - warmStart;
  const warmShot = join(dataDir, 'bangbang-warm-offline.png');
  await page.screenshot({ path: warmShot });
  await context.close();
  rmSync(profile, { recursive: true, force: true });
  return { scenario: 'bangbang', url: `${base}/games/bangbang/html5/?debug=1`,
    coldMs, warmOfflineMs: warmMs, cache: assets, cold, warmScreenshot: warmShot,
    coldScreenshot: coldShot, errors };
}

(async () => {
  if (!scenario || !['all', 'home', 'mini', 'bangbang'].includes(scenario)) {
    throw new Error('scenario must be all, home, mini or bangbang');
  }
  mkdirSync(outDir, { recursive: true });
  const server = await startServer();
  let browser;
  try {
    browser = await chromium.launch({ headless: true,
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  } catch (error) {
    server.kill('SIGTERM');
    throw error;
  }
  const result = { env: env(), runs: [] };
  try {
    if (scenario === 'all' || scenario === 'home') {
      for (let i = 0; i < samples; i++) {
        result.runs.push(await runPage(browser, `home-${i + 1}`, `${base}/`,
          async (page) => page.waitForLoadState('load', { timeout: 60000 }), durationMs, outDir));
      }
    }
    if (scenario === 'all' || scenario === 'mini') {
      for (let i = 0; i < samples; i++) {
        result.runs.push(await runPage(browser, `2048-${i + 1}`, `${base}/games/2048/`,
          async (page) => page.waitForLoadState('load', { timeout: 60000 }),
          durationMs, outDir));
      }
    }
    if (scenario === 'all' || scenario === 'bangbang') {
      result.runs.push(await runBangbang(browser, durationMs, outDir));
    }
  } finally {
    await browser.close();
    server.kill('SIGTERM');
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = join(outDir, `baseline-${stamp}.json`);
  writeFileSync(file, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({ file, runs: result.runs.map((r) => ({ scenario: r.scenario, readyMs: r.readyMs, coldMs: r.coldMs, warmOfflineMs: r.warmOfflineMs })) }, null, 2));
})().catch((error) => { console.error(error); process.exitCode = 1; });
