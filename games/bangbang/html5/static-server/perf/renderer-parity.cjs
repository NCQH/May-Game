// Run: node games/bangbang/html5/static-server/perf/renderer-parity.cjs
// Contract parity: the same draw sequence through legacy WebGL and Pixi.
const { chromium } = require('@playwright/test');
const { createServer } = require('./serve.cjs');

(async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 }, deviceScaleFactor: 1 });
    await page.route('**/renderer-parity.html', (route) => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta charset="utf-8"><title>renderer parity</title>',
    }));
    await page.goto(origin + '/renderer-parity.html');
    const result = await page.evaluate(async () => {
      const { SpriteSurface } = await import('/games/bangbang/html5/sprite_surface.js');
      const { PixiSurface } = await import('/games/bangbang/html5/pixi_surface.js');
      const make = (color, pattern) => {
        const canvas = document.createElement('canvas');
        canvas.width = 64; canvas.height = 64;
        const c = canvas.getContext('2d');
        c.fillStyle = color; c.fillRect(0, 0, 64, 64);
        if (pattern) { c.fillStyle = '#fff'; c.fillRect(8, 8, 24, 24); c.fillStyle = '#000'; c.fillRect(32, 32, 24, 24); }
        return canvas;
      };
      const red = make('#e05040', true), blue = make('#4070e0'), green = make('#60c060', true);
      const width = 420, height = 320;
      const legacyCanvas = document.createElement('canvas');
      const pixiCanvas = document.createElement('canvas');
      document.body.append(legacyCanvas, pixiCanvas);
      const legacy = new SpriteSurface(legacyCanvas);
      const pixi = new PixiSurface(pixiCanvas);
      legacy.resize(width, height, 1);
      pixi.resize(width, height, 1);
      const draw = (surface) => {
        surface.clear();
        surface.draw(red, { sw: 64, sh: 64, x: 90, y: 90, width: 64, height: 64 });
        surface.draw(blue, { sx: 0, sy: 0, sw: 64, sh: 64, x: 180, y: 90, width: 48, height: 80, rotation: .4, alpha: .7 });
        surface.draw(green, { sw: 64, sh: 64, x: 280, y: 100, width: 60, height: 60, flipX: true, bitmapSmoothing: false });
        surface.draw(red, { sw: 64, sh: 64, x: 100, y: 220, width: 72, height: 48, additive: true });
        surface.withTransform(220, 220, .6, () => {
          surface.draw(green, { sw: 64, sh: 64, x: 220, y: 220, width: 80, height: 80 });
        });
        surface.withColorMatrix([
          1, .2, 0, 0, 10,
          0, 1, 0, 0, 0,
          0, 0, 1, 0, 0,
          0, 0, 0, 1, 0,
        ], () => {
          surface.draw(blue, { sw: 64, sh: 64, x: 350, y: 220, width: 56, height: 56 });
        });
        surface.present?.();
      };
      const read = (surface) => {
        const gl = surface.gl;
        const pixels = new Uint8Array(surface.canvas.width * surface.canvas.height * 4);
        gl.readPixels(0, 0, surface.canvas.width, surface.canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
      };
      legacy.clear(); draw(legacy);
      const legacyPixels = read(legacy);
      draw(pixi);
      const pixiPixels = read(pixi);
      let differing = 0, maxDelta = 0, large = 0;
      let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
      for (let i = 0; i < legacyPixels.length; i += 4) {
        let delta = 0;
        for (let c = 0; c < 4; c += 1) delta = Math.max(delta, Math.abs(legacyPixels[i + c] - pixiPixels[i + c]));
        if (delta > 12) differing += 1;
        if (delta > 48) { large += 1; const px = (i / 4) % legacyCanvas.width, py = Math.floor(i / 4 / legacyCanvas.width); minX = Math.min(minX, px); maxX = Math.max(maxX, px); minY = Math.min(minY, py); maxY = Math.max(maxY, py); }
        maxDelta = Math.max(maxDelta, delta);
      }
      const sample = (pixels, x, y) => { const i = ((legacyCanvas.height - 1 - y) * legacyCanvas.width + x) * 4; return [pixels[i], pixels[i + 1], pixels[i + 2], pixels[i + 3]]; };
      const samples = { green: [sample(legacyPixels, 280, 100), sample(pixiPixels, 280, 100)], filtered: [sample(legacyPixels, 350, 220), sample(pixiPixels, 350, 220)] };
      const total = legacyPixels.length / 4;
      legacy.dispose(); pixi.dispose();
      return {
        total,
        differing,
        ratio: differing / total,
        maxDelta, large, bbox: large ? {minX, minY, maxX, maxY} : null, samples,
        legacyBackend: legacy.snapshot().backend,
        pixiBackend: pixi.snapshot().backend,
      };
    });
    console.log(JSON.stringify(result, null, 2));
    if (result.legacyBackend !== 'WebGL' || result.pixiBackend !== 'Pixi WebGL') throw new Error('unexpected renderer backends');
    if (result.ratio > 0.03 || result.large / result.total > 0.005) throw new Error('renderer parity outside tolerance');
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
