// Run: node .../renderer-bench.cjs [sprites]
const { chromium } = require('@playwright/test');
const { createServer } = require('./serve.cjs');
const count = Number(process.argv[2] || 1200);
(async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    await page.route('**/renderer-bench.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>bench</title>' }));
    await page.goto(origin + '/renderer-bench.html');
    const result = await page.evaluate(async (count) => {
      const { SpriteSurface } = await import('/games/bangbang/html5/sprite_surface.js');
      const { PixiSurface } = await import('/games/bangbang/html5/pixi_surface.js');
      const image = document.createElement('canvas'); image.width = 32; image.height = 32;
      const c = image.getContext('2d'); c.fillStyle = '#60c060'; c.fillRect(0, 0, 32, 32);
      const legacyCanvas = document.createElement('canvas'), pixiCanvas = document.createElement('canvas');
      document.body.append(legacyCanvas, pixiCanvas);
      const legacy = new SpriteSurface(legacyCanvas), pixi = new PixiSurface(pixiCanvas);
      legacy.resize(800, 600, 1); pixi.resize(800, 600, 1);
      const draw = (surface) => {
        surface.clear();
        for (let i = 0; i < count; i += 1) {
          surface.draw(image, { sw: 32, sh: 32, x: (i * 37) % 780 + 10, y: (i * 53) % 580 + 10,
            width: 24, height: 24, alpha: .8, rotation: (i % 8) * .1 });
        }
        surface.present?.();
      };
      draw(legacy); draw(pixi);
      const measure = (fn, runs = 12) => {
        const times = [];
        for (let i = 0; i < runs; i += 1) { const start = performance.now(); fn(); times.push(performance.now() - start); }
        times.sort((a, b) => a - b);
        return { median: times[Math.floor(times.length / 2)], p95: times[Math.floor(times.length * .95)] };
      };
      const legacyTime = measure(() => draw(legacy));
      const pixiTime = measure(() => draw(pixi));
      legacy.dispose(); pixi.dispose();
      return { count, legacy: legacyTime, pixi: pixiTime, ratio: legacyTime.median / pixiTime.median };
    }, count);
    console.log(JSON.stringify(result, null, 2));
    if (result.ratio < 0.8) throw new Error('Pixi regressed against legacy');
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
