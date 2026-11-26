// High-performance layered alcohol-marker coloring engine with smart stay-in-lines masking,
// bloom-fill animations, glitter & rainbow ink, pan/zoom, undo/redo, and IndexedDB persistence.

const DB_NAME = 'critters_coloring_studio_v1';
const STORE_NAME = 'artwork';

function openDB() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) return resolve(null);
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function dbGet(key) {
  const db = await openDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch (_) {
      resolve(null);
    }
  });
}

async function dbSet(key, value) {
  const db = await openDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch (_) {
      resolve();
    }
  });
}

async function dbDelete(key) {
  const db = await openDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch (_) {
      resolve();
    }
  });
}

export async function getAllSavedIds() {
  const db = await openDB();
  if (!db) return new Set();
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAllKeys();
      req.onsuccess = () => resolve(new Set(req.result || []));
      req.onerror = () => resolve(new Set());
    } catch (_) {
      resolve(new Set());
    }
  });
}

export class ColoringEngine {
  constructor(canvas, sound, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.sound = sound;
    this.callbacks = callbacks;

    this.page = null;
    this.w = 1600;
    this.h = 900;

    // Offscreen layer stack
    this.paperCanvas = document.createElement('canvas');
    this.paperCtx = this.paperCanvas.getContext('2d');

    this.colorCanvas = document.createElement('canvas');
    this.colorCtx = this.colorCanvas.getContext('2d');

    this.strokeCanvas = document.createElement('canvas');
    this.strokeCtx = this.strokeCanvas.getContext('2d');

    this.strokeMaskedCanvas = document.createElement('canvas');
    this.strokeMaskedCtx = this.strokeMaskedCanvas.getContext('2d');

    this.maskCanvas = document.createElement('canvas');
    this.maskCtx = this.maskCanvas.getContext('2d');

    this.lineCanvas = document.createElement('canvas');
    this.lineCtx = this.lineCanvas.getContext('2d');

    // Flood-fill barrier & reusable typed arrays
    this.barrier = null;
    this.maskBuf = null;
    this.floodStack = null;

    // Active tool state
    this.tool = 'smart-marker'; // 'smart-marker' | 'bucket' | 'glitter' | 'freehand' | 'eraser'
    this.color = '#FF1744';
    this.brushSize = 26;
    this.rainbowHue = 0;

    // Active stroke state
    this.isDrawing = false;
    this.hasActiveMask = false;
    this.activeMaskBounds = null;
    this.lastPt = null;
    this.strokeDirty = false;
    this.glitterAccum = 0;

    // Bloom fill animations & particles
    this.activeBlooms = [];
    this.particles = [];
    this.rafId = null;

    // Undo / Redo stacks (ImageData snapshots)
    this.undoStack = [];
    this.redoStack = [];
    this.maxUndo = 32;

    // Auto-save debounce timer
    this._saveTimer = null;
    this.isDirtyPage = false;

    this._startLoop();
  }

  _startLoop() {
    const tick = (now) => {
      let needsRender = false;
      if (this.activeBlooms.length > 0) {
        this._stepBlooms(now);
        needsRender = true;
      }
      if (this.particles.length > 0) {
        this._stepParticles();
        needsRender = true;
      }
      if (needsRender) {
        this.render();
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _buildPaperTexture() {
    const w = this.w;
    const h = this.h;
    this.paperCanvas.width = w;
    this.paperCanvas.height = h;
    const ctx = this.paperCtx;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);

    // Ultra-subtle tactile Bristol marker paper grain (tile 128x128 repeated)
    const tile = document.createElement('canvas');
    tile.width = 128;
    tile.height = 128;
    const tctx = tile.getContext('2d');
    const img = tctx.createImageData(128, 128);
    const d = img.data;
    let seed = 1337;
    for (let i = 0; i < d.length; i += 4) {
      seed = (seed * 16807) % 2147483647;
      const v = 250 + (seed % 6); // 250..255 ultra-delicate tooth
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = Math.min(255, v - 1);
      d[i + 3] = 255;
    }
    tctx.putImageData(img, 0, 0);
    const pat = ctx.createPattern(tile, 'repeat');
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, w, h);
  }

  async loadPage(page) {
    // Flush any active animations or pending saves on previous page
    this._commitAllBloomsImmediate();
    if (this.page && this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
      await this._saveNow();
    }

    this.page = page;
    this.w = page.width;
    this.h = page.height;
    this.isDirtyPage = false;

    for (const c of [
      this.canvas,
      this.colorCanvas,
      this.strokeCanvas,
      this.strokeMaskedCanvas,
      this.maskCanvas,
      this.lineCanvas
    ]) {
      c.width = this.w;
      c.height = this.h;
    }

    this._buildPaperTexture();
    this.colorCtx.clearRect(0, 0, this.w, this.h);
    this.strokeCtx.clearRect(0, 0, this.w, this.h);
    this.strokeMaskedCtx.clearRect(0, 0, this.w, this.h);
    this.maskCtx.clearRect(0, 0, this.w, this.h);
    this.lineCtx.clearRect(0, 0, this.w, this.h);
    this.particles = [];
    this.activeBlooms = [];

    // Load crisp transparent line art PNG
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = page.src;
    });

    this.lineCtx.drawImage(img, 0, 0, this.w, this.h);

    // Precompute fast flood-fill barrier mask from line art alpha channel
    const lineData = this.lineCtx.getImageData(0, 0, this.w, this.h).data;
    const total = this.w * this.h;
    this.barrier = new Uint8Array(total);
    this.maskBuf = new Uint8Array(total);
    this.floodStack = new Int32Array(total);

    for (let i = 0; i < total; i++) {
      // Alpha >= 155 counts as a crisp black outline boundary
      this.barrier[i] = lineData[i * 4 + 3] >= 155 ? 1 : 0;
    }

    // Restore saved artwork from IndexedDB if present
    const savedBlob = await dbGet(page.id);
    if (savedBlob) {
      try {
        const url = URL.createObjectURL(savedBlob);
        const savedImg = await new Promise((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = url;
        });
        this.colorCtx.drawImage(savedImg, 0, 0, this.w, this.h);
        URL.revokeObjectURL(url);
        this.isDirtyPage = true;
      } catch (_) {}
    }

    // Initialize clean undo history
    this.undoStack = [this.colorCtx.getImageData(0, 0, this.w, this.h)];
    this.redoStack = [];
    this._emitHistory();
    this.render();
  }

  _emitHistory() {
    if (this.callbacks.onHistoryChange) {
      this.callbacks.onHistoryChange(this.undoStack.length > 1, this.redoStack.length > 0);
    }
  }

  _pushHistory() {
    const snap = this.colorCtx.getImageData(0, 0, this.w, this.h);
    this.undoStack.push(snap);
    if (this.undoStack.length > this.maxUndo) {
      this.undoStack.shift();
    }
    this.redoStack = [];
    this.isDirtyPage = true;
    this._emitHistory();
    this._scheduleSave();
  }

  undo() {
    this._commitAllBloomsImmediate();
    if (this.undoStack.length <= 1) return false;
    const current = this.undoStack.pop();
    this.redoStack.push(current);
    const prev = this.undoStack[this.undoStack.length - 1];
    this.colorCtx.putImageData(prev, 0, 0);
    this._emitHistory();
    this._scheduleSave();
    this.render();
    return true;
  }

  redo() {
    this._commitAllBloomsImmediate();
    if (this.redoStack.length === 0) return false;
    const next = this.redoStack.pop();
    this.undoStack.push(next);
    this.colorCtx.putImageData(next, 0, 0);
    this._emitHistory();
    this._scheduleSave();
    this.render();
    return true;
  }

  async clearPage() {
    this._commitAllBloomsImmediate();
    this.colorCtx.clearRect(0, 0, this.w, this.h);
    this.strokeCtx.clearRect(0, 0, this.w, this.h);
    this.particles = [];
    this._pushHistory();
    if (this.page) {
      await dbDelete(this.page.id);
      if (this.callbacks.onSavedStateChange) {
        this.callbacks.onSavedStateChange(this.page.id, false);
      }
    }
    this.render();
  }

  _scheduleSave() {
    if (!this.page) return;
    if (this._saveTimer) clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this._saveNow();
    }, 450);
  }

  async _saveNow() {
    if (!this.page) return;
    const pageId = this.page.id;
    return new Promise((resolve) => {
      this.colorCanvas.toBlob(async (blob) => {
        if (blob) {
          await dbSet(pageId, blob);
          if (this.callbacks.onSavedStateChange) {
            this.callbacks.onSavedStateChange(pageId, true);
          }
        }
        resolve();
      }, 'image/png');
    });
  }

  // Find nearest open (non-line) pixel within small radius so tapping near a black line feels effortless
  _findOpenSeed(cx, cy) {
    const w = this.w;
    const h = this.h;
    const ix = Math.max(0, Math.min(w - 1, Math.round(cx)));
    const iy = Math.max(0, Math.min(h - 1, Math.round(cy)));
    if (this.barrier[iy * w + ix] === 0) return { x: ix, y: iy };

    for (let r = 1; r <= 5; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          const nx = ix + dx;
          const ny = iy + dy;
          if (nx >= 0 && nx < w && ny >= 0 && ny < h && this.barrier[ny * w + nx] === 0) {
            return { x: nx, y: ny };
          }
        }
      }
    }
    return null;
  }

  // Fast scanline flood-fill with 1px dilation under anti-aliased line edges -> ZERO white halo!
  _computeRegionMask(cx, cy, targetMaskCanvas = this.maskCanvas) {
    const seed = this._findOpenSeed(cx, cy);
    if (!seed) return null;

    const w = this.w;
    const h = this.h;
    const barrier = this.barrier;
    const mask = this.maskBuf;
    mask.fill(0);

    const stack = this.floodStack;
    let sp = 0;
    stack[sp++] = seed.y * w + seed.x;

    let minX = seed.x, maxX = seed.x, minY = seed.y, maxY = seed.y;
    let count = 0;

    while (sp > 0) {
      const idx = stack[--sp];
      const y = (idx / w) | 0;
      let x = idx - y * w;
      const rowOff = y * w;

      if (mask[rowOff + x] || barrier[rowOff + x]) continue;

      // Scan left
      let lx = x;
      while (lx > 0 && !mask[rowOff + lx - 1] && !barrier[rowOff + lx - 1]) {
        lx--;
      }
      // Scan right
      let rx = x;
      while (rx < w - 1 && !mask[rowOff + rx + 1] && !barrier[rowOff + rx + 1]) {
        rx++;
      }

      if (lx < minX) minX = lx;
      if (rx > maxX) maxX = rx;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      let spanAbove = false;
      let spanBelow = false;

      for (let px = lx; px <= rx; px++) {
        mask[rowOff + px] = 1;
        count++;

        if (y > 0) {
          const upIdx = rowOff - w + px;
          const openUp = !mask[upIdx] && !barrier[upIdx];
          if (!spanAbove && openUp) {
            stack[sp++] = upIdx;
            spanAbove = true;
          } else if (spanAbove && !openUp) {
            spanAbove = false;
          }
        }

        if (y < h - 1) {
          const dnIdx = rowOff + w + px;
          const openDn = !mask[dnIdx] && !barrier[dnIdx];
          if (!spanBelow && openDn) {
            stack[sp++] = dnIdx;
            spanBelow = true;
          } else if (spanBelow && !openDn) {
            spanBelow = false;
          }
        }
      }
    }

    if (count === 0) return null;

    // Expand bounding box by 2px to tuck dilated ink smoothly beneath the anti-aliased black outline
    const bx0 = Math.max(0, minX - 2);
    const by0 = Math.max(0, minY - 2);
    const bx1 = Math.min(w - 1, maxX + 2);
    const by1 = Math.min(h - 1, maxY + 2);
    const bw = bx1 - bx0 + 1;
    const bh = by1 - by0 + 1;

    const mCtx = targetMaskCanvas.getContext('2d');
    mCtx.clearRect(0, 0, w, h);

    const imgData = mCtx.createImageData(bw, bh);
    const data = imgData.data;

    for (let y = by0; y <= by1; y++) {
      const row = y * w;
      const dy = (y - by0) * bw;
      for (let x = bx0; x <= bx1; x++) {
        let hit = mask[row + x];
        if (!hit) {
          // 1px dilation checks 8-neighbors so corners under diagonal lines stay 100% seamless
          if (
            (x > 0 && mask[row + x - 1]) ||
            (x < w - 1 && mask[row + x + 1]) ||
            (y > 0 && mask[row - w + x]) ||
            (y < h - 1 && mask[row + w + x]) ||
            (x > 0 && y > 0 && mask[row - w + x - 1]) ||
            (x < w - 1 && y > 0 && mask[row - w + x + 1]) ||
            (x > 0 && y < h - 1 && mask[row + w + x - 1]) ||
            (x < w - 1 && y < h - 1 && mask[row + w + x + 1])
          ) {
            hit = 1;
          }
        }
        if (hit) {
          const p = (dy + (x - bx0)) * 4;
          data[p] = 255;
          data[p + 1] = 255;
          data[p + 2] = 255;
          data[p + 3] = 255;
        }
      }
    }

    mCtx.putImageData(imgData, bx0, by0);
    return { x: bx0, y: by0, w: bw, h: bh, seedX: seed.x, seedY: seed.y, count };
  }

  _resolveStrokeColor(stepDist = 0) {
    if (this.color === 'rainbow') {
      this.rainbowHue = (this.rainbowHue + stepDist * 0.45 + 1.4) % 360;
      return `hsl(${this.rainbowHue.toFixed(1)}, 98%, 54%)`;
    }
    return this.color;
  }

  _makeFillStyle(ctx, bounds) {
    if (this.color === 'rainbow') {
      const g = ctx.createLinearGradient(bounds.x, bounds.y, bounds.x + bounds.w, bounds.y + bounds.h);
      g.addColorStop(0.0, '#FF1744');
      g.addColorStop(0.18, '#FF8C00');
      g.addColorStop(0.36, '#FFE600');
      g.addColorStop(0.54, '#00E65A');
      g.addColorStop(0.72, '#00B8FF');
      g.addColorStop(0.88, '#8E24FF');
      g.addColorStop(1.0, '#FF24B8');
      return g;
    }
    return this.color;
  }

  // Pointer Down on canvas (in image pixel coordinates)
  beginInteraction(x, y) {
    if (!this.page) return;

    if (this.tool === 'bucket') {
      this._triggerBloomFill(x, y);
      return;
    }

    this._commitAllBloomsImmediate();
    this.isDrawing = true;
    this.strokeDirty = false;
    this.lastPt = { x, y };
    this.glitterAccum = 0;

    this.strokeCtx.clearRect(0, 0, this.w, this.h);
    this.strokeMaskedCtx.clearRect(0, 0, this.w, this.h);

    if (this.tool === 'smart-marker' || this.tool === 'glitter') {
      const bounds = this._computeRegionMask(x, y, this.maskCanvas);
      if (!bounds) {
        this.isDrawing = false;
        this.hasActiveMask = false;
        return;
      }
      this.hasActiveMask = true;
      this.activeMaskBounds = bounds;
    } else {
      this.hasActiveMask = false;
      this.activeMaskBounds = null;
    }

    this.sound.startStroke();
    this._drawSegment(x, y, x + 0.01, y + 0.01);
    this.render();
  }

  moveInteraction(x, y) {
    if (!this.isDrawing || !this.lastPt) return;
    const dx = x - this.lastPt.x;
    const dy = y - this.lastPt.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.75) return;

    this._drawSegment(this.lastPt.x, this.lastPt.y, x, y, dist);
    this.sound.updateStroke(dist, this.tool === 'glitter');
    this.lastPt = { x, y };
    this.render();
  }

  endInteraction() {
    if (!this.isDrawing) return;
    this.isDrawing = false;
    this.sound.stopStroke();

    if (this.strokeDirty) {
      if (this.tool === 'eraser') {
        // Already erased directly on colorCanvas
      } else if (this.hasActiveMask && this.activeMaskBounds) {
        this._composeMaskedStroke();
        const b = this.activeMaskBounds;
        this.colorCtx.save();
        this.colorCtx.globalAlpha = 0.96;
        this.colorCtx.drawImage(this.strokeMaskedCanvas, b.x, b.y, b.w, b.h, b.x, b.y, b.w, b.h);
        this.colorCtx.restore();
      } else {
        this.colorCtx.save();
        this.colorCtx.globalAlpha = 0.94;
        this.colorCtx.drawImage(this.strokeCanvas, 0, 0);
        this.colorCtx.restore();
      }
      this.strokeCtx.clearRect(0, 0, this.w, this.h);
      this.strokeMaskedCtx.clearRect(0, 0, this.w, this.h);
      this._pushHistory();
    }

    this.hasActiveMask = false;
    this.activeMaskBounds = null;
    this.lastPt = null;
    this.render();
  }

  _drawSegment(x0, y0, x1, y1, dist = 1) {
    this.strokeDirty = true;

    if (this.tool === 'eraser') {
      const ctx = this.colorCtx;
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = this.brushSize * 1.25;
      ctx.strokeStyle = '#000';
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.restore();
      return;
    }

    const ctx = this.strokeCtx;
    const strokeColor = this._resolveStrokeColor(dist);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Juicy alcohol-marker stroke with subtle soft bleed edge
    ctx.lineWidth = this.brushSize;
    ctx.strokeStyle = strokeColor;
    ctx.shadowColor = strokeColor;
    ctx.shadowBlur = 1.2;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    // Subtle bright inner wet-marker core highlight for plush dimension
    if (this.tool !== 'glitter') {
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 0.14;
      ctx.lineWidth = Math.max(2, this.brushSize * 0.42);
      ctx.strokeStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(x0 - this.brushSize * 0.12, y0 - this.brushSize * 0.12);
      ctx.lineTo(x1 - this.brushSize * 0.12, y1 - this.brushSize * 0.12);
      ctx.stroke();
    }

    // Glitter / shimmer magic flecks
    if (this.tool === 'glitter') {
      ctx.shadowBlur = 0;
      this.glitterAccum += dist;
      const step = Math.max(4, this.brushSize * 0.24);
      while (this.glitterAccum >= step) {
        this.glitterAccum -= step;
        const t = Math.random();
        const gx = x0 + (x1 - x0) * t + (Math.random() - 0.5) * this.brushSize * 0.9;
        const gy = y0 + (y1 - y0) * t + (Math.random() - 0.5) * this.brushSize * 0.9;
        const r = 1.4 + Math.random() * (this.brushSize * 0.11);
        ctx.fillStyle = Math.random() > 0.35 ? 'rgba(255,255,255,0.95)' : 'rgba(255,244,170,0.95)';
        if (Math.random() > 0.55) {
          this._drawFourPointStar(ctx, gx, gy, r * 1.9);
        } else {
          ctx.beginPath();
          ctx.arc(gx, gy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Also emit tiny live floating twinkle particles
      if (Math.random() < 0.35) {
        this._spawnSparkles(x1, y1, strokeColor, 1);
      }
    }

    ctx.restore();
  }

  _drawFourPointStar(ctx, x, y, r) {
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.quadraticCurveTo(x, y, x, y + r);
    ctx.quadraticCurveTo(x, y, x - r, y);
    ctx.quadraticCurveTo(x, y, x, y - r);
    ctx.closePath();
    ctx.fill();
  }

  _composeMaskedStroke() {
    if (!this.activeMaskBounds) return;
    const b = this.activeMaskBounds;
    const mctx = this.strokeMaskedCtx;
    mctx.clearRect(b.x, b.y, b.w, b.h);
    mctx.globalCompositeOperation = 'source-over';
    mctx.drawImage(this.strokeCanvas, b.x, b.y, b.w, b.h, b.x, b.y, b.w, b.h);
    mctx.globalCompositeOperation = 'destination-in';
    mctx.drawImage(this.maskCanvas, b.x, b.y, b.w, b.h, b.x, b.y, b.w, b.h);
    mctx.globalCompositeOperation = 'source-over';
  }

  // Instant Bloom-Fill Bucket with juicy expanding ink animation
  _triggerBloomFill(x, y) {
    // Commit any previous rapid bloom first so fast tapping never drops regions
    this._commitAllBloomsImmediate();

    const regionCanvas = document.createElement('canvas');
    regionCanvas.width = this.w;
    regionCanvas.height = this.h;
    const bounds = this._computeRegionMask(x, y, regionCanvas);
    if (!bounds) return;

    const corners = [
      Math.hypot(bounds.seedX - bounds.x, bounds.seedY - bounds.y),
      Math.hypot(bounds.seedX - (bounds.x + bounds.w), bounds.seedY - bounds.y),
      Math.hypot(bounds.seedX - bounds.x, bounds.seedY - (bounds.y + bounds.h)),
      Math.hypot(bounds.seedX - (bounds.x + bounds.w), bounds.seedY - (bounds.y + bounds.h))
    ];
    const maxR = Math.max(...corners) + 12;

    const animCanvas = document.createElement('canvas');
    animCanvas.width = bounds.w;
    animCanvas.height = bounds.h;

    this.activeBlooms.push({
      bounds,
      regionCanvas,
      animCanvas,
      color: this.color,
      startTime: performance.now(),
      duration: Math.min(280, Math.max(155, maxR * 0.42)),
      maxR,
      progress: 0
    });

    this.sound.playBloom();
    this._spawnSparkles(bounds.seedX, bounds.seedY, this.color === 'rainbow' ? '#FFE600' : this.color, 7);
    this.render();
  }

  _stepBlooms(now) {
    const remaining = [];
    for (const bloom of this.activeBlooms) {
      const t = Math.min(1, (now - bloom.startTime) / bloom.duration);
      bloom.progress = 1 - Math.pow(1 - t, 3); // silky ease-out cubic
      if (t >= 1) {
        this._commitBloom(bloom);
      } else {
        remaining.push(bloom);
      }
    }
    this.activeBlooms = remaining;
  }

  _commitAllBloomsImmediate() {
    if (this.activeBlooms.length === 0) return;
    for (const bloom of this.activeBlooms) {
      this._commitBloom(bloom);
    }
    this.activeBlooms = [];
  }

  _commitBloom(bloom) {
    const { bounds, regionCanvas, animCanvas, color } = bloom;
    const actx = animCanvas.getContext('2d');
    actx.clearRect(0, 0, bounds.w, bounds.h);
    actx.globalCompositeOperation = 'source-over';
    actx.drawImage(regionCanvas, bounds.x, bounds.y, bounds.w, bounds.h, 0, 0, bounds.w, bounds.h);
    actx.globalCompositeOperation = 'source-in';

    if (color === 'rainbow') {
      const g = actx.createLinearGradient(0, 0, bounds.w, bounds.h);
      g.addColorStop(0.0, '#FF1744');
      g.addColorStop(0.18, '#FF8C00');
      g.addColorStop(0.36, '#FFE600');
      g.addColorStop(0.54, '#00E65A');
      g.addColorStop(0.72, '#00B8FF');
      g.addColorStop(0.88, '#8E24FF');
      g.addColorStop(1.0, '#FF24B8');
      actx.fillStyle = g;
    } else {
      actx.fillStyle = color;
    }
    actx.fillRect(0, 0, bounds.w, bounds.h);
    actx.globalCompositeOperation = 'source-over';

    this.colorCtx.drawImage(animCanvas, bounds.x, bounds.y);
    this._pushHistory();
  }

  _spawnSparkles(x, y, color, count = 6) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.6;
      const spd = 1.2 + Math.random() * 3.4;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 0.6,
        size: 3.5 + Math.random() * 4.5,
        color: i % 2 === 0 ? color : '#FFFFFF',
        life: 1.0,
        decay: 0.032 + Math.random() * 0.025
      });
    }
  }

  spawnCelebrationBurst() {
    const colors = ['#FF1744', '#FF8C00', '#FFE600', '#00E65A', '#00B8FF', '#8E24FF', '#FF24B8'];
    for (let i = 0; i < 42; i++) {
      this.particles.push({
        x: this.w * (0.15 + Math.random() * 0.7),
        y: this.h * (0.2 + Math.random() * 0.45),
        vx: (Math.random() - 0.5) * 9,
        vy: -3 - Math.random() * 7,
        size: 5 + Math.random() * 6,
        color: colors[i % colors.length],
        life: 1.0,
        decay: 0.015 + Math.random() * 0.012
      });
    }
    this.render();
  }

  _stepParticles() {
    const next = [];
    for (const p of this.particles) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.12;
      p.vx *= 0.97;
      p.life -= p.decay;
      if (p.life > 0) next.push(p);
    }
    this.particles = next;
  }

  render() {
    const ctx = this.ctx;
    // 1. Crisp sunlit paper layer
    ctx.drawImage(this.paperCanvas, 0, 0);

    // 2. Committed user coloring layer
    ctx.drawImage(this.colorCanvas, 0, 0);

    // 3. In-progress bloom-fill animations
    for (const bloom of this.activeBlooms) {
      const { bounds, regionCanvas, animCanvas, color, maxR, progress } = bloom;
      const r = Math.max(4, maxR * progress);
      const actx = animCanvas.getContext('2d');
      actx.clearRect(0, 0, bounds.w, bounds.h);
      actx.globalCompositeOperation = 'source-over';
      actx.drawImage(regionCanvas, bounds.x, bounds.y, bounds.w, bounds.h, 0, 0, bounds.w, bounds.h);
      actx.globalCompositeOperation = 'source-in';

      if (color === 'rainbow') {
        const g = actx.createLinearGradient(0, 0, bounds.w, bounds.h);
        g.addColorStop(0.0, '#FF1744');
        g.addColorStop(0.18, '#FF8C00');
        g.addColorStop(0.36, '#FFE600');
        g.addColorStop(0.54, '#00E65A');
        g.addColorStop(0.72, '#00B8FF');
        g.addColorStop(0.88, '#8E24FF');
        g.addColorStop(1.0, '#FF24B8');
        actx.fillStyle = g;
      } else {
        actx.fillStyle = color;
      }

      actx.beginPath();
      actx.arc(bounds.seedX - bounds.x, bounds.seedY - bounds.y, r, 0, Math.PI * 2);
      actx.fill();
      actx.globalCompositeOperation = 'source-over';

      ctx.drawImage(animCanvas, bounds.x, bounds.y);
    }

    // 4. Active live stroke layer
    if (this.isDrawing && this.strokeDirty && this.tool !== 'eraser') {
      if (this.hasActiveMask && this.activeMaskBounds) {
        this._composeMaskedStroke();
        const b = this.activeMaskBounds;
        ctx.save();
        ctx.globalAlpha = 0.96;
        ctx.drawImage(this.strokeMaskedCanvas, b.x, b.y, b.w, b.h, b.x, b.y, b.w, b.h);
        ctx.restore();
      } else {
        ctx.save();
        ctx.globalAlpha = 0.94;
        ctx.drawImage(this.strokeCanvas, 0, 0);
        ctx.restore();
      }
    }

    // 5. Razor-sharp jet-black line art ALWAYS cleanly on top!
    ctx.drawImage(this.lineCanvas, 0, 0);

    // 6. Sparkle & celebration particles on top
    if (this.particles.length > 0) {
      ctx.save();
      for (const p of this.particles) {
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.color;
        this._drawFourPointStar(ctx, p.x, p.y, p.size * p.life);
      }
      ctx.restore();
    }
  }

  exportPNG() {
    this._commitAllBloomsImmediate();
    const out = document.createElement('canvas');
    out.width = this.w;
    out.height = this.h;
    const octx = out.getContext('2d');
    octx.fillStyle = '#FFFFFF';
    octx.fillRect(0, 0, this.w, this.h);
    octx.drawImage(this.colorCanvas, 0, 0);
    octx.drawImage(this.lineCanvas, 0, 0);

    const link = document.createElement('a');
    link.download = `critters-${this.page ? this.page.id : 'art'}.png`;
    link.href = out.toDataURL('image/png');
    link.click();

    this.sound.playSaveChime();
    this.spawnCelebrationBurst();
  }
}
