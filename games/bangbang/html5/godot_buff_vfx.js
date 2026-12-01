// Frame player for Godot buff effects pre-exported to the current WebP-sheet
// shape (one image + frame rectangles). No Godot runtime or JSON atlas needed.
export class GodotBuffVfx {
  constructor(url = './godot-buff-vfx.json', {fps = 30} = {}) {
    this.url = url; this.fps = fps; this.catalog = null; this.images = new Map();
    this.pending = new Set(); this.enabled = false;
    this.ready = this.load();
  }
  async load() {
    try {
      const response = await fetch(this.url, {cache: 'no-store'});
      if (response.ok) this.catalog = await response.json();
    } catch { this.catalog = null; }
    return this.catalog;
  }
  has(id) { return Boolean(this.catalog?.[String(id)]); }
  image(id) {
    const row = this.catalog?.[String(id)];
    if (!row) return null;
    const key = String(id);
    const loaded = this.images.get(key);
    if (loaded) return loaded.complete && loaded.naturalWidth ? loaded : null;
    if (this.pending.has(key)) return null;
    this.pending.add(key);
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => { this.images.set(key, image); this.pending.delete(key); };
    image.onerror = () => this.pending.delete(key);
    image.src = row.url;
    this.images.set(key, image);
    return null;
  }
  draw(surface, id, now, x, y, {scale = 1, alpha = 1} = {}) {
    const row = this.catalog?.[String(id)];
    if (!row || !row.frames?.length) return false;
    const image = this.image(id);
    if (!image) return false;
    const frame = row.frames[Math.floor(now / 1000 * this.fps) % row.frames.length];
    const pivot = frame.pivot || [frame.w / 2, frame.h / 2];
    surface.draw(image, {
      sx: frame.sx, sy: frame.sy, sw: frame.w, sh: frame.h,
      x: x + (frame.w / 2 - pivot[0]) * scale,
      y: y + (frame.h / 2 - pivot[1]) * scale,
      width: frame.w * scale, height: frame.h * scale, alpha,
    });
    return true;
  }
}
