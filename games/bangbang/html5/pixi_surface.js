// Production PixiJS backend for the battle canvas. It implements the same
// surface contract as SpriteSurface; BattleView and BattleInput are unchanged.
import {
  Application, BaseTexture, BLEND_MODES, ColorMatrixFilter, Container, Matrix,
  Rectangle, SCALE_MODES, Sprite, Texture,
} from './vendor/pixi/pixi.mjs';

export class PixiSurface {
  constructor(canvas, {onContextLost = () => {}} = {}) {
    this.canvas = canvas;
    this.width = 1; this.height = 1; this.pixelRatio = 1;
    this.drawCalls = 0; this.textureBytes = 0; this.lost = false;
    this.fallbackReason = null; this.backend = 'Pixi WebGL';
    this.textures = new Map(); this.frames = new Map();
    this.pool = []; this.active = 0; this.parents = [];
    this.transform = {scale: 1, x: 0, y: 0};
    this.groupCapture = null;
    this.uploadStats = {count: 0, bytes: 0, totalMs: 0, maxMs: 0, warmCount: 0, warmBytes: 0, warmMs: 0};
    this.app = new Application({
      view: canvas, width: 1, height: 1, resolution: 1, autoDensity: false, autoStart: false,
      antialias: false, backgroundAlpha: 1, backgroundColor: 0x090e12,
      powerPreference: 'high-performance', preserveDrawingBuffer: false,
    });
    this.app.stop();
    this.root = this.app.stage;
    this.parents = [this.root];
    this.gl = this.app.renderer.gl;
    try {
      const extension = this.gl.getExtension('WEBGL_debug_renderer_info');
      this.driver = extension ? {
        vendor: this.gl.getParameter(extension.UNMASKED_VENDOR_WEBGL),
        renderer: this.gl.getParameter(extension.UNMASKED_RENDERER_WEBGL),
      } : {vendor: null, renderer: null};
    } catch { this.driver = {vendor: null, renderer: null}; }
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault(); this.lost = true; onContextLost();
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.lost = false; onContextLost({restored: true});
    });
  }

  get parent() { return this.parents[this.parents.length - 1]; }

  base(image, nearest = false) {
    const key = `${nearest ? 'n' : 'l'}:${imageSrcId(image)}`;
    let base = this.textures.get(key);
    if (base) return base;
    base = new BaseTexture(image, {scaleMode: nearest ? SCALE_MODES.NEAREST : SCALE_MODES.LINEAR});
    const bytes = (image.naturalWidth || image.width) * (image.naturalHeight || image.height) * 4;
    this.textures.set(key, base);
    this.textureBytes += bytes;
    const begun = performance.now();
    try { this.app.renderer.texture.bind(base); } catch { /* first draw uploads it */ }
    const elapsed = performance.now() - begun, stats = this.uploadStats;
    stats.count += 1; stats.bytes += bytes; stats.totalMs += elapsed; stats.maxMs = Math.max(stats.maxMs, elapsed);
    return base;
  }

  texture(image, {nearest = false} = {}) { return this.base(image, nearest); }

  frameTexture(image, sx, sy, sw, sh, nearest) {
    const key = `${nearest ? 'n' : 'l'}:${imageSrcId(image)}:${sx}:${sy}:${sw}:${sh}`;
    let texture = this.frames.get(key);
    if (texture) return texture;
    texture = new Texture(this.base(image, nearest), new Rectangle(sx, sy, sw, sh));
    this.frames.set(key, texture);
    return texture;
  }

  acquire() {
    let sprite = this.pool[this.active];
    if (!sprite) {
      sprite = new Sprite();
      sprite.anchor.set(0.5);
      this.pool.push(sprite);
    }
    this.active += 1;
    this.parent.addChild(sprite);
    return sprite;
  }

  draw(image, {sx = 0, sy = 0, sw, sh, x, y, width = sw, height = sh,
    rotation = 0, alpha = 1, flipX = false, flipY = false, additive = false,
    matrix = null, bitmapSmoothing} = {}) {
    if (!image || !sw || !sh || !width || !height || alpha <= 0 || this.lost) return;
    x = x * this.transform.scale + this.transform.x;
    y = y * this.transform.scale + this.transform.y;
    width *= this.transform.scale;
    height *= this.transform.scale;
    const options = {sx, sy, sw, sh, x, y, width, height, rotation, alpha, flipX, flipY,
      additive, matrix, bitmapSmoothing};
    if (this.groupCapture) { this.groupCapture.push({image, options}); return; }
    this.drawSprite(image, options);
  }

  drawSprite(image, {sx, sy, sw, sh, x, y, width, height, rotation, alpha,
    flipX, flipY, additive, matrix, bitmapSmoothing}) {
    if (matrix) {
      const holder = new Container();
      holder.position.set(x, y);
      holder.setFromMatrix?.(new Matrix(...matrix, 0, 0));
      const sprite = this.acquire();
      sprite.parent?.removeChild(sprite);
      holder.addChild(sprite);
      this.parent.addChild(holder);
      this.setSprite(sprite, image, {sx, sy, sw, sh, width, height, alpha,
        flipX, flipY, additive, bitmapSmoothing, rotation: 0});
      this.drawCalls += 1;
      return;
    }
    const sprite = this.acquire();
    this.setSprite(sprite, image, {sx, sy, sw, sh, x, y, width, height, rotation,
      alpha, flipX, flipY, additive, bitmapSmoothing});
    this.drawCalls += 1;
  }

  setSprite(sprite, image, {sx, sy, sw, sh, x = 0, y = 0, width, height, rotation,
    alpha, flipX, flipY, additive, bitmapSmoothing}) {
    sprite.texture = this.frameTexture(image, sx, sy, sw, sh, bitmapSmoothing === false);
    sprite.position.set(x, y);
    sprite.rotation = rotation;
    sprite.width = width; sprite.height = height;
    sprite.alpha = alpha;
    sprite.scale.x = Math.abs(sprite.scale.x) * (flipX ? -1 : 1);
    sprite.scale.y = Math.abs(sprite.scale.y) * (flipY ? -1 : 1);
    sprite.blendMode = additive ? BLEND_MODES.ADD : BLEND_MODES.NORMAL;
  }

  withTransform(x, y, scale, draw) {
    const old = this.transform;
    this.transform = {scale: old.scale * scale,
      x: old.x + old.scale * x * (1 - scale), y: old.y + old.scale * y * (1 - scale)};
    try { return draw(); } finally { this.transform = old; }
  }

  withColorMatrix(matrix, draw, {alpha = 1, key = ''} = {}) {
    if (this.groupCapture) throw new Error('Nested native color filters are not supported');
    const commands = []; this.groupCapture = commands;
    try { draw(); } finally { this.groupCapture = null; }
    const holder = new Container();
    holder.alpha = alpha;
    if (Array.isArray(matrix) && matrix.length === 20) {
      const adapted = matrix.map((value, index) => index % 5 === 4 ? value / 255 : value);
      const filter = new ColorMatrixFilter();
      filter.matrix = adapted;
      holder.filters = [filter];
    }
    const parent = this.parent;
    parent.addChild(holder);
    const previous = this.parents[this.parents.length - 1];
    this.parents[this.parents.length - 1] = holder;
    try { for (const command of commands) this.drawSprite(command.image, command.options); }
    finally { this.parents[this.parents.length - 1] = previous; }
    return {drawn: commands.length > 0, applied: true, backend: this.backend, key};
  }

  resize(width, height, pixelRatio = Math.min(devicePixelRatio || 1, 2)) {
    this.width = Math.max(1, width); this.height = Math.max(1, height);
    this.pixelRatio = pixelRatio;
    this.app.renderer.resolution = pixelRatio;
    this.app.renderer.resize(this.width, this.height);
    const gl = this.app.renderer.gl;
    if (gl) this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  }

  clear() {
    this.drawCalls = 0; this.active = 0;
    this.root.removeChildren();
    this.parents = [this.root];
  }

  present() { if (!this.lost) this.app.render(); }

  async prepareTextures(urls, images, {current = () => true, progress = () => {},
    maxBytes = 384 * 1024 * 1024, batchMs = 4} = {}) {
    const begun = performance.now();
    const result = {count: 0, bytes: 0, skipped: 0, cancelled: false, elapsedMs: 0};
    let bytes = this.textureBytes;
    const queue = [];
    for (const url of new Set(urls || [])) {
      const image = images.get(url);
      if (!image) continue;
      const size = (image.naturalWidth || image.width) * (image.naturalHeight || image.height) * 4;
      if (this.textures.has(`l:${imageSrcId(image)}`)) continue;
      if (bytes + size > maxBytes) { result.skipped += 1; continue; }
      bytes += size; queue.push({image, size});
    }
    let index = 0;
    progress({stage: 'graphics', completed: 0, total: queue.length});
    while (index < queue.length) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (!current() || this.lost) { result.cancelled = true; break; }
      const batch = performance.now();
      do {
        const item = queue[index++];
        this.base(item.image);
        result.count += 1; result.bytes += item.size;
      } while (index < queue.length && performance.now() - batch < batchMs);
      progress({stage: 'graphics', completed: index, total: queue.length});
    }
    result.elapsedMs = performance.now() - begun;
    this.prewarmResult = result;
    return result;
  }

  releaseTexture(image) {
    const id = imageSrcId(image);
    for (const [key, base] of this.textures) {
      if (!key.endsWith(`:${id}`)) continue;
      try { base.destroy(true); } catch { /* already released */ }
      this.textures.delete(key);
    }
    for (const [key, texture] of this.frames) {
      if (key.split(':').includes(String(id))) { try { texture.destroy(false); } catch {} this.frames.delete(key); }
    }
  }

  snapshot() {
    return {backend: this.backend, preference: 'pixi', fallbackReason: this.fallbackReason,
      contextLost: this.lost, ...this.driver, maxTextureSize: this.maxTextureSize || null,
      textureBytes: this.textureBytes, uploads: {...this.uploadStats},
      drawCalls: this.drawCalls, pooledSprites: this.pool.length,
      colorFilter: {backend: this.backend, passes: 0, framePasses: 0, failures: 0}};
  }

  dispose() {
    // BattleView disposes on every non-scene update but reuses the surface
    // for the next battle, so release textures/sprites without destroying app.
    this.clear();
    for (const base of this.textures.values()) { try { base.destroy(true); } catch {} }
    this.textures.clear(); this.frames.clear(); this.pool = []; this.active = 0;
    this.textureBytes = 0;
  }

}

let imageIds = new WeakMap(), nextImageId = 1;
function imageSrcId(image) {
  let id = imageIds.get(image);
  if (!id) { id = nextImageId++; imageIds.set(image, id); }
  return id;
}
