import { PAGES, LEFT_MARKERS, RIGHT_MARKERS } from './pages.js';
import { SoundEngine } from './sound.js';
import { ColoringEngine, getAllSavedIds } from './engine.js';

const sound = new SoundEngine();
const canvas = document.getElementById('art-canvas');
const stage = document.getElementById('stage');
const sheetWrap = document.getElementById('sheet-wrap');
const rackLeft = document.getElementById('rack-left');
const rackRight = document.getElementById('rack-right');
const penCursor = document.getElementById('pen-cursor');
const cursorNib = document.getElementById('cursor-nib');
const cursorBody = document.getElementById('cursor-body');
const refCard = document.getElementById('ref-card');
const refImg = document.getElementById('ref-img');
const btnRef = document.getElementById('btn-ref');
const btnUndo = document.getElementById('btn-undo');
const btnRedo = document.getElementById('btn-redo');
const btnSound = document.getElementById('btn-sound');
const btnClear = document.getElementById('btn-clear');
const clearConfirm = document.getElementById('clear-confirm');
const btnClearYes = document.getElementById('btn-clear-yes');
const btnClearNo = document.getElementById('btn-clear-no');
const btnSave = document.getElementById('btn-save');
const btnGallery = document.getElementById('btn-gallery');
const btnGalleryClose = document.getElementById('btn-gallery-close');
const galleryOverlay = document.getElementById('gallery-overlay');
const galleryGrid = document.getElementById('gallery-grid');
const sizeGroup = document.getElementById('size-group');

let currentPage = PAGES[0];
let savedIds = new Set();
let isRefOpen = false;
let spacePanning = false;
let isMobileLayout = window.innerWidth <= 780;

// Viewport pan & zoom transform state (sheet-wrap coordinates inside stage)
const view = {
  scale: 1,
  minScale: 0.4,
  maxScale: 6.0,
  x: 0,
  y: 0,
  baseW: 1600,
  baseH: 900
};

const engine = new ColoringEngine(canvas, sound, {
  onHistoryChange(canUndo, canRedo) {
    btnUndo.disabled = !canUndo;
    btnRedo.disabled = !canRedo;
  },
  onSavedStateChange(pageId, isSaved) {
    if (isSaved) savedIds.add(pageId);
    else savedIds.delete(pageId);
    updateGalleryBadges();
  }
});

// Build glossy realistic 3D SVG alcohol marker pen
function createMarkerSVG(marker, direction) {
  const gradId = `mgrad-${marker.id}-${direction}`;
  const isRainbow = Boolean(marker.isRainbow);
  const bodyFill = isRainbow ? `url(#${gradId}-rb)` : marker.color;
  const nibFill = isRainbow ? `url(#${gradId}-rb)` : marker.tip;

  const rainbowDefs = isRainbow
    ? `<linearGradient id="${gradId}-rb" x1="0" y1="0" x2="1" y2="1">
         <stop offset="0%" stop-color="#FF1744"/>
         <stop offset="20%" stop-color="#FF9100"/>
         <stop offset="40%" stop-color="#FFE600"/>
         <stop offset="60%" stop-color="#00E676"/>
         <stop offset="80%" stop-color="#00B0FF"/>
         <stop offset="100%" stop-color="#D500F9"/>
       </linearGradient>`
    : '';

  if (direction === 'up') {
    // Upright marker for narrow mobile bottom dock
    return `
      <svg viewBox="0 0 42 82" xmlns="http://www.w3.org/2000/svg">
        <defs>
          ${rainbowDefs}
          <linearGradient id="${gradId}" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#000" stop-opacity="0.16"/>
            <stop offset="28%" stop-color="#fff" stop-opacity="0.46"/>
            <stop offset="56%" stop-color="#fff" stop-opacity="0.04"/>
            <stop offset="100%" stop-color="#000" stop-opacity="0.22"/>
          </linearGradient>
        </defs>
        <!-- Felt nib -->
        <path d="M16 14 L19 4 C20 2 22 2 23 4 L26 14 Z" fill="${nibFill}"/>
        <!-- Collar -->
        <path d="M11 24 L15 13 L27 13 L31 24 Z" fill="#F6F6F7" stroke="rgba(0,0,0,0.08)" stroke-width="0.8"/>
        <!-- Glossy barrel -->
        <rect x="7" y="23" width="28" height="58" rx="9" fill="${bodyFill}"/>
        <rect x="7" y="23" width="28" height="58" rx="9" fill="url(#${gradId})"/>
        <rect x="13" y="27" width="4.2" height="46" rx="2.1" fill="rgba(255,255,255,0.48)"/>
      </svg>`;
  }

  // Horizontal marker pointing inward (right for left rack, left for right rack)
  const flip = direction === 'left' ? 'transform="scale(-1, 1) translate(-96, 0)"' : '';
  return `
    <svg viewBox="0 0 96 42" xmlns="http://www.w3.org/2000/svg">
      <defs>
        ${rainbowDefs}
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.48"/>
          <stop offset="34%" stop-color="#ffffff" stop-opacity="0.12"/>
          <stop offset="68%" stop-color="#000000" stop-opacity="0.03"/>
          <stop offset="100%" stop-color="#000000" stop-opacity="0.24"/>
        </linearGradient>
      </defs>
      <g ${flip}>
        <!-- Barrel body -->
        <rect x="-4" y="6" width="66" height="30" rx="10" fill="${bodyFill}"/>
        <rect x="-4" y="6" width="66" height="30" rx="10" fill="url(#${gradId})"/>
        <!-- Specular shine stripe -->
        <rect x="4" y="11" width="50" height="5.2" rx="2.6" fill="rgba(255,255,255,0.52)"/>
        <!-- Sleek tapered white/metallic collar -->
        <path d="M58 7 L75 12.5 L75 29.5 L58 35 Z" fill="#F8F8FA" stroke="rgba(0,0,0,0.08)" stroke-width="0.8"/>
        <path d="M58 7 L75 12.5 L75 20 L58 18 Z" fill="rgba(255,255,255,0.6)"/>
        <!-- Colored ink ring accent -->
        <rect x="61" y="8" width="4.5" height="26" rx="2" fill="${bodyFill}" opacity="0.88"/>
        <!-- Juicy pointed felt nib -->
        <path d="M75 14 L91 18.2 C93.5 19 93.5 23 91 23.8 L75 28 Z" fill="${nibFill}"/>
        <path d="M76 16.5 L88 19.4" stroke="rgba(255,255,255,0.55)" stroke-width="2" stroke-linecap="round"/>
      </g>
    </svg>`;
}

function renderMarkerRacks() {
  isMobileLayout = window.innerWidth <= 780;
  rackLeft.innerHTML = '';
  rackRight.innerHTML = '';

  if (isMobileLayout) {
    rackLeft.classList.add('mobile-merged');
    const all = [...LEFT_MARKERS, ...RIGHT_MARKERS];
    all.forEach((m, idx) => {
      const btn = makeMarkerButton(m, 'up', idx);
      rackLeft.appendChild(btn);
    });
    rackLeft.appendChild(makeCustomColorOrb());
  } else {
    rackLeft.classList.remove('mobile-merged');
    LEFT_MARKERS.forEach((m, idx) => {
      rackLeft.appendChild(makeMarkerButton(m, 'right', idx));
    });
    RIGHT_MARKERS.forEach((m, idx) => {
      rackRight.appendChild(makeMarkerButton(m, 'left', idx + LEFT_MARKERS.length));
    });
    rackRight.appendChild(makeCustomColorOrb());
  }
  syncActiveColorUI();
}

function makeMarkerButton(marker, dir, idx) {
  const btn = document.createElement('button');
  btn.className = 'marker-btn';
  btn.dataset.color = marker.color;
  btn.setAttribute('aria-label', marker.id);
  btn.innerHTML = createMarkerSVG(marker, dir);
  btn.addEventListener('click', () => {
    selectColor(marker.color, 0.85 + (idx % 11) * 0.045);
  });
  return btn;
}

function makeCustomColorOrb() {
  const wrap = document.createElement('label');
  wrap.className = 'custom-color-orb';
  wrap.id = 'custom-color-orb';
  wrap.setAttribute('aria-label', 'Custom Color');
  const inp = document.createElement('input');
  inp.type = 'color';
  inp.value = engine.color === 'rainbow' ? '#FF1744' : engine.color;
  inp.addEventListener('input', (e) => {
    selectColor(e.target.value, 1.15, true);
  });
  wrap.appendChild(inp);
  return wrap;
}

function selectColor(color, pitch = 1.0, isCustom = false) {
  engine.color = color;
  // Auto-switch back from eraser or pan when picking a color!
  if (engine.tool === 'eraser' || engine.tool === 'pan') {
    setTool('smart-marker', false);
  }
  sound.playPop(pitch);
  syncActiveColorUI(isCustom);
}

function isLightHex(hex) {
  if (!hex || !hex.startsWith('#') || hex.length < 7) return false;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b > 175;
}

function syncActiveColorUI(isCustom = false) {
  const isRainbow = engine.color === 'rainbow';
  const accent = isRainbow ? '#8E1CFF' : engine.color;
  document.documentElement.style.setProperty('--active-color', accent);
  document.documentElement.style.setProperty('--active-fg', !isRainbow && isLightHex(accent) ? '#1d1f27' : '#ffffff');

  let matchedPreset = false;
  document.querySelectorAll('.marker-btn').forEach((btn) => {
    const match = btn.dataset.color.toLowerCase() === engine.color.toLowerCase();
    btn.classList.toggle('active', match);
    if (match) matchedPreset = true;
  });

  const orb = document.getElementById('custom-color-orb');
  if (orb) {
    orb.classList.toggle('active', isCustom || !matchedPreset);
  }

  document.querySelectorAll('.tool-btn').forEach((btn) => {
    btn.classList.toggle('rainbow-active', btn.classList.contains('active') && isRainbow && btn.dataset.tool !== 'eraser' && btn.dataset.tool !== 'pan');
  });

  // Update floating marker cursor color
  if (isRainbow) {
    cursorNib.setAttribute('fill', '#FF14C8');
    cursorBody.setAttribute('fill', '#8E1CFF');
  } else if (engine.tool === 'eraser') {
    cursorNib.setAttribute('fill', '#FFC1CC');
    cursorBody.setAttribute('fill', '#F4F4F6');
  } else {
    cursorNib.setAttribute('fill', engine.color);
    cursorBody.setAttribute('fill', engine.color);
  }
}

// Tool switching
function setTool(toolName, playAudio = true) {
  engine.tool = toolName;
  document.querySelectorAll('.tool-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tool === toolName);
  });
  const usesSize = toolName === 'smart-marker' || toolName === 'glitter' || toolName === 'freehand' || toolName === 'eraser';
  sizeGroup.classList.toggle('muted', !usesSize);
  stage.classList.toggle('pan-mode', toolName === 'pan');
  if (toolName === 'pan') {
    hidePenCursor();
  }
  syncActiveColorUI();
  if (playAudio) sound.playPop(1.08);
}

document.querySelectorAll('.tool-btn').forEach((btn) => {
  btn.addEventListener('click', () => setTool(btn.dataset.tool));
});

// Brush size switching
document.querySelectorAll('.size-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    engine.brushSize = Number(btn.dataset.size);
    document.querySelectorAll('.size-btn').forEach((b) => b.classList.toggle('active', b === btn));
    sound.playPop(0.95);
  });
});

// Undo / Redo / Sound / Clear / Save / Reference Peek
btnUndo.addEventListener('click', () => {
  if (engine.undo()) sound.playPop(0.82);
});
btnRedo.addEventListener('click', () => {
  if (engine.redo()) sound.playPop(1.12);
});

btnSound.addEventListener('click', () => {
  const on = sound.toggle();
  btnSound.classList.toggle('active-soft', on);
  btnSound.querySelector('.ico-sound-on').classList.toggle('hidden', !on);
  btnSound.querySelector('.ico-sound-off').classList.toggle('hidden', on);
  if (on) sound.playPop(1.2);
});

function openDeleteConfirm() {
  hidePenCursor();
  clearConfirm.classList.remove('hidden');
  btnClearNo.focus();
  sound.playPop(0.75);
}

function closeDeleteConfirm() {
  clearConfirm.classList.add('hidden');
}

btnClear.addEventListener('click', openDeleteConfirm);
btnClearNo.addEventListener('click', closeDeleteConfirm);
clearConfirm.addEventListener('click', (e) => {
  if (e.target === clearConfirm) closeDeleteConfirm();
});
btnClearYes.addEventListener('click', async () => {
  closeDeleteConfirm();
  await engine.clearPage();
  sound.playPop(0.65);
});

let saveFlashTimer = null;
btnSave.addEventListener('click', () => {
  engine.exportPNG();
  const icoSave = btnSave.querySelector('.ico-save');
  const icoSaved = btnSave.querySelector('.ico-saved');
  btnSave.classList.add('saved-flash');
  if (icoSave && icoSaved) {
    icoSave.classList.add('hidden');
    icoSaved.classList.remove('hidden');
  }
  clearTimeout(saveFlashTimer);
  saveFlashTimer = setTimeout(() => {
    btnSave.classList.remove('saved-flash');
    if (icoSave && icoSaved) {
      icoSaved.classList.add('hidden');
      icoSave.classList.remove('hidden');
    }
  }, 1150);
});

btnRef.addEventListener('click', () => {
  if (!currentPage.ref) return;
  isRefOpen = !isRefOpen;
  refCard.classList.toggle('hidden', !isRefOpen);
  btnRef.classList.toggle('active-soft', isRefOpen);
  sound.playPop(1.05);
});

// Pan & Zoom Viewport Math
function applyTransform() {
  sheetWrap.style.width = `${view.baseW}px`;
  sheetWrap.style.height = `${view.baseH}px`;
  sheetWrap.style.transform = `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`;
}

function fitSheetToStage() {
  const rect = stage.getBoundingClientRect();
  const styles = getComputedStyle(stage);
  const padL = parseFloat(styles.paddingLeft);
  const padR = parseFloat(styles.paddingRight);
  const padT = parseFloat(styles.paddingTop);
  const padB = parseFloat(styles.paddingBottom);

  const availW = Math.max(120, rect.width - padL - padR);
  const availH = Math.max(120, rect.height - padT - padB);

  const fitScale = Math.min(availW / view.baseW, availH / view.baseH);
  view.scale = fitScale;
  view.minScale = fitScale * 0.8;
  view.maxScale = Math.max(4.5, fitScale * 6.0);

  // sheetWrap is inside flex-centered stage; position relative to top-left of stage cleanly
  sheetWrap.style.position = 'absolute';
  sheetWrap.style.left = '0';
  sheetWrap.style.top = '0';

  view.x = padL + (availW - view.baseW * view.scale) / 2;
  view.y = padT + (availH - view.baseH * view.scale) / 2;
  applyTransform();
}

function zoomAt(clientX, clientY, factor) {
  const rect = stage.getBoundingClientRect();
  const sx = clientX - rect.left;
  const sy = clientY - rect.top;

  const oldScale = view.scale;
  const newScale = Math.max(view.minScale, Math.min(view.maxScale, oldScale * factor));
  const ratio = newScale / oldScale;

  view.x = sx - (sx - view.x) * ratio;
  view.y = sy - (sy - view.y) * ratio;
  view.scale = newScale;
  applyTransform();
}

document.getElementById('btn-zoom-in').addEventListener('click', () => {
  const r = stage.getBoundingClientRect();
  zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.32);
  sound.playPop(1.1);
});
document.getElementById('btn-zoom-out').addEventListener('click', () => {
  const r = stage.getBoundingClientRect();
  zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1 / 1.32);
  sound.playPop(0.9);
});
document.getElementById('btn-zoom-fit').addEventListener('click', () => {
  fitSheetToStage();
  sound.playPop(1.0);
});

// Convert pointer client coordinates to exact canvas image pixel coordinates
function clientToImage(clientX, clientY) {
  const rect = stage.getBoundingClientRect();
  const sx = clientX - rect.left;
  const sy = clientY - rect.top;
  return {
    x: (sx - view.x) / view.scale,
    y: (sy - view.y) / view.scale
  };
}

// Live tilted marker pen cursor tracking
let lastCursorX = 0;
function updatePenCursor(clientX, clientY, isPressed = false) {
  if (engine.tool === 'pan' || spacePanning) {
    hidePenCursor();
    return;
  }
  const dx = clientX - lastCursorX;
  lastCursorX = clientX;
  const tilt = Math.max(-16, Math.min(16, dx * 0.7)) + (isPressed ? -6 : 0);
  stage.classList.add('hide-native-cursor');
  penCursor.classList.remove('hidden');
  // Tip of nib sits at (4, 58) inside 54x54 SVG -> offset precisely so nib touches pointer
  penCursor.style.transform = `translate3d(${clientX - 3}px, ${clientY - 51}px, 0) rotate(${tilt.toFixed(1)}deg) scale(${isPressed ? 0.94 : 1})`;
}

function hidePenCursor() {
  stage.classList.remove('hide-native-cursor');
  penCursor.classList.add('hidden');
}

// Unified multi-touch pinch-zoom + pan + single-pointer drawing
const activePointers = new Map();
let isPanning = false;
let panLast = null;
let pinchPrevDist = null;
let pinchPrevMid = null;

stage.addEventListener('pointerdown', (e) => {
  if (e.target.closest('.ref-card')) return;
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
  try { stage.setPointerCapture(e.pointerId); } catch (_) {}

  // Two-finger pinch/pan gesture
  if (activePointers.size === 2) {
    engine.endInteraction();
    isPanning = false;
    const pts = [...activePointers.values()];
    pinchPrevDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    pinchPrevMid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
    return;
  }

  // Middle click, Spacebar pan, or Pan tool
  if (e.button === 1 || spacePanning || engine.tool === 'pan') {
    isPanning = true;
    panLast = { x: e.clientX, y: e.clientY };
    stage.classList.add('panning');
    hidePenCursor();
    return;
  }

  if (e.button !== 0) return;

  const pt = clientToImage(e.clientX, e.clientY);
  if (pt.x < 0 || pt.y < 0 || pt.x >= view.baseW || pt.y >= view.baseH) {
    // Clicking desk outside sheet allows easy panning!
    isPanning = true;
    panLast = { x: e.clientX, y: e.clientY };
    stage.classList.add('panning');
    return;
  }

  if (e.pointerType !== 'touch') {
    updatePenCursor(e.clientX, e.clientY, true);
  }
  engine.beginInteraction(pt.x, pt.y);
});

stage.addEventListener('pointermove', (e) => {
  if (activePointers.has(e.pointerId)) {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
  }

  if (activePointers.size === 2 && pinchPrevDist && pinchPrevMid) {
    const pts = [...activePointers.values()];
    const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };

    view.x += mid.x - pinchPrevMid.x;
    view.y += mid.y - pinchPrevMid.y;
    if (dist > 10 && pinchPrevDist > 10) {
      zoomAt(mid.x, mid.y, dist / pinchPrevDist);
    } else {
      applyTransform();
    }
    pinchPrevDist = dist;
    pinchPrevMid = mid;
    return;
  }

  if (isPanning && panLast) {
    view.x += e.clientX - panLast.x;
    view.y += e.clientY - panLast.y;
    panLast = { x: e.clientX, y: e.clientY };
    applyTransform();
    return;
  }

  const pt = clientToImage(e.clientX, e.clientY);
  const inside = pt.x >= 0 && pt.y >= 0 && pt.x < view.baseW && pt.y < view.baseH;
  if (e.pointerType !== 'touch') {
    if (inside || engine.isDrawing) {
      updatePenCursor(e.clientX, e.clientY, engine.isDrawing);
    } else {
      hidePenCursor();
    }
  }

  if (engine.isDrawing) {
    engine.moveInteraction(pt.x, pt.y);
  }
});

function releasePointer(e) {
  activePointers.delete(e.pointerId);
  if (activePointers.size < 2) {
    pinchPrevDist = null;
    pinchPrevMid = null;
  }
  if (isPanning) {
    isPanning = false;
    panLast = null;
    stage.classList.remove('panning');
  }
  if (engine.isDrawing) {
    engine.endInteraction();
  }
}

stage.addEventListener('pointerup', releasePointer);
stage.addEventListener('pointercancel', releasePointer);
stage.addEventListener('pointerleave', () => {
  if (!engine.isDrawing) hidePenCursor();
});

// Smooth wheel zoom toward cursor
stage.addEventListener('wheel', (e) => {
  e.preventDefault();
  const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
  zoomAt(e.clientX, e.clientY, factor);
}, { passive: false });

// Keyboard shortcuts (zero UI clutter, effortless power-user flow)
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !spacePanning) {
    spacePanning = true;
    stage.classList.add('pan-mode');
    hidePenCursor();
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) engine.redo();
    else engine.undo();
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    engine.redo();
  }
  if (e.key === 'Escape') {
    if (!clearConfirm.classList.contains('hidden')) closeDeleteConfirm();
    if (!galleryOverlay.classList.contains('hidden')) closeGallery();
  }
  if (e.key === '=' || e.key === '+') {
    const r = stage.getBoundingClientRect();
    zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.25);
  }
  if (e.key === '-') {
    const r = stage.getBoundingClientRect();
    zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1 / 1.25);
  }
  if (e.key === '0') {
    fitSheetToStage();
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') {
    spacePanning = false;
    if (engine.tool !== 'pan') stage.classList.remove('pan-mode');
  }
});

// Visual Gallery Overlay
function buildGallery() {
  galleryGrid.innerHTML = '';
  PAGES.forEach((page) => {
    const card = document.createElement('button');
    card.className = `gallery-card ${page.kind === 'mix' ? 'is-mix' : ''}`;
    card.dataset.id = page.id;
    card.setAttribute('aria-label', page.id);

    const img = document.createElement('img');
    img.src = page.thumb;
    img.loading = 'lazy';
    img.alt = '';
    card.appendChild(img);

    const dot = document.createElement('span');
    dot.className = 'saved-dot hidden';
    card.appendChild(dot);

    card.addEventListener('click', () => {
      sound.playPop(1.06);
      openPage(page);
      closeGallery();
    });

    galleryGrid.appendChild(card);
  });
  updateGalleryBadges();
}

function updateGalleryBadges() {
  galleryGrid.querySelectorAll('.gallery-card').forEach((card) => {
    const id = card.dataset.id;
    card.classList.toggle('active', currentPage && currentPage.id === id);
    const dot = card.querySelector('.saved-dot');
    if (dot) dot.classList.toggle('hidden', !savedIds.has(id));
  });
}

function openGallery() {
  updateGalleryBadges();
  galleryOverlay.classList.remove('hidden');
  sound.playPop(1.0);
}

function closeGallery() {
  galleryOverlay.classList.add('hidden');
}

btnGallery.addEventListener('click', openGallery);
btnGalleryClose.addEventListener('click', closeGallery);
galleryOverlay.addEventListener('click', (e) => {
  if (e.target === galleryOverlay) closeGallery();
});

// Load a coloring page smoothly
async function openPage(page) {
  currentPage = page;
  view.baseW = page.width;
  view.baseH = page.height;

  // Toggle reference peek button only when page has a colored reference
  if (page.ref) {
    btnRef.classList.remove('hidden');
    refImg.src = page.ref;
  } else {
    btnRef.classList.add('hidden');
    isRefOpen = false;
    refCard.classList.add('hidden');
    btnRef.classList.remove('active-soft');
  }

  await engine.loadPage(page);
  fitSheetToStage();
  updateGalleryBadges();
}

// Responsive resize handling
let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const nextMobile = window.innerWidth <= 780;
    if (nextMobile !== isMobileLayout) {
      renderMarkerRacks();
    }
    fitSheetToStage();
  }, 80);
});

// Bootstrap studio
async function init() {
  savedIds = await getAllSavedIds();
  renderMarkerRacks();
  buildGallery();
  setTool('smart-marker', false);
  const reqId = new URLSearchParams(window.location.search).get('page');
  const startPage = (reqId && PAGES.find((p) => p.id === reqId)) || PAGES[0];
  await openPage(startPage);
}

init();
