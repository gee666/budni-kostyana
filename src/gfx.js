// Low-level pixel helpers shared by every drawing module.
// Everything on screen is drawn with these, there are no image files.

export const W = 640;
export const H = 360;

export const PAL = {
  ink: '#14121f', navy: '#1d1b33', night: '#2a2a4a', slate: '#3d4466', steel: '#5a6988',
  fog: '#8b9bb4', mist: '#c0cbdc', white: '#f4f4f4',
  wall0: '#2e2a45', wall1: '#3b3558', wall2: '#4d4670', wall3: '#655d8c',
  wood0: '#3e2731', wood1: '#743f39', wood2: '#b86f50', wood3: '#e4a672',
  red0: '#6b1a2b', red1: '#a22633', red2: '#e43b44', orange: '#f77622', amber: '#feae34', yellow: '#fee761',
  green0: '#193c3e', green1: '#265c42', green2: '#3e8948', green3: '#63c74d', lime: '#c0f08a',
  blue0: '#124e89', blue1: '#0099db', cyan: '#2ce8f5',
  plum: '#68386c', pink: '#b55088', rose: '#f6757a',
  violet0: '#3b2a6e', violet1: '#5a3fa0', violet2: '#8e5fd8', violet3: '#c9a6ff',
  skin0: '#8a5a4a', skin1: '#c28569', skin2: '#e8b796', skin3: '#f6d6bd',
};

export const BAYER4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];

export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w | 0);
  c.height = Math.max(1, h | 0);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  return [c, ctx];
}

export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r, g, b) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return '#' + ((1 << 24) | (c(r) << 16) | (c(g) << 8) | c(b)).toString(16).slice(1);
}

const mixCache = new Map();
export function mix(a, b, t) {
  const tq = Math.round(Math.max(0, Math.min(1, t)) * 32) / 32;
  const key = a + b + tq;
  let v = mixCache.get(key);
  if (v) return v;
  const A = hexToRgb(a), B = hexToRgb(b);
  v = rgbToHex(A[0] + (B[0] - A[0]) * tq, A[1] + (B[1] - A[1]) * tq, A[2] + (B[2] - A[2]) * tq);
  mixCache.set(key, v);
  return v;
}

// amt < 0 darkens toward ink, amt > 0 lightens toward white
export function shade(c, amt) {
  return amt < 0 ? mix(c, PAL.ink, -amt) : mix(c, '#ffffff', amt);
}

export function rect(ctx, x, y, w, h, c) {
  ctx.fillStyle = c;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

export function px(ctx, x, y, c) {
  ctx.fillStyle = c;
  ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
}

export function frame(ctx, x, y, w, h, c) {
  x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
  ctx.fillStyle = c;
  ctx.fillRect(x, y, w, 1);
  ctx.fillRect(x, y + h - 1, w, 1);
  ctx.fillRect(x, y, 1, h);
  ctx.fillRect(x + w - 1, y, 1, h);
}

export function line(ctx, x0, y0, x1, y1, c) {
  x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
  ctx.fillStyle = c;
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (let i = 0; i < 2000; i++) {
    ctx.fillRect(x0, y0, 1, 1);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

export function disc(ctx, cx, cy, r, c) {
  cx = Math.round(cx); cy = Math.round(cy);
  ctx.fillStyle = c;
  const r2 = r * r + r * 0.8;
  const R = Math.ceil(r);
  for (let y = -R; y <= R; y++) {
    const span = Math.floor(Math.sqrt(Math.max(0, r2 - y * y)));
    if (y * y <= r2) ctx.fillRect(cx - span, cy + y, span * 2 + 1, 1);
  }
}

export function ring(ctx, cx, cy, r, c) {
  cx = Math.round(cx); cy = Math.round(cy);
  ctx.fillStyle = c;
  const steps = Math.max(8, Math.ceil(r * 7));
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    ctx.fillRect(Math.round(cx + Math.cos(a) * r), Math.round(cy + Math.sin(a) * r), 1, 1);
  }
}

// Fills a rect with a 4x4 ordered-dither blend of two colours. t=0 gives c1, t=1 gives c2.
export function ditherRect(ctx, x, y, w, h, c1, c2, t) {
  x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
  rect(ctx, x, y, w, h, c1);
  const lvl = Math.round(t * 16);
  if (lvl <= 0) return;
  ctx.fillStyle = c2;
  if (lvl >= 16) { ctx.fillRect(x, y, w, h); return; }
  for (let j = 0; j < h; j++) {
    const yy = y + j;
    for (let i = 0; i < w; i++) {
      const xx = x + i;
      if (BAYER4[(yy & 3) * 4 + (xx & 3)] < lvl) ctx.fillRect(xx, yy, 1, 1);
    }
  }
}

// Vertical gradient through a list of colours, banded and dithered like hand-made pixel art.
export function ditherGradV(ctx, x, y, w, h, colors) {
  x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
  const n = colors.length - 1;
  for (let j = 0; j < h; j++) {
    const f = (j / Math.max(1, h - 1)) * n;
    const i = Math.min(n - 1, Math.floor(f));
    const t = f - i;
    const lvl = Math.round(t * 16);
    const yy = y + j;
    ctx.fillStyle = colors[i];
    ctx.fillRect(x, yy, w, 1);
    if (lvl > 0) {
      ctx.fillStyle = colors[i + 1];
      for (let k = 0; k < w; k++) {
        const xx = x + k;
        if (BAYER4[(yy & 3) * 4 + (xx & 3)] < lvl) ctx.fillRect(xx, yy, 1, 1);
      }
    }
  }
}

// rows: array of strings, map: {char: colour}. Space and '.' are transparent.
export function spriteFromRows(rows, map) {
  const h = rows.length;
  const w = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const [c, ctx] = makeCanvas(w, h);
  for (let y = 0; y < h; y++) {
    const r = rows[y];
    for (let x = 0; x < r.length; x++) {
      const col = map[r[x]];
      if (col) { ctx.fillStyle = col; ctx.fillRect(x, y, 1, 1); }
    }
  }
  return c;
}

// Returns a copy of the sprite padded by 1px with a solid outline around opaque pixels.
export function outlined(src, color) {
  const [c, ctx] = makeCanvas(src.width + 2, src.height + 2);
  const [s, sctx] = makeCanvas(src.width, src.height);
  sctx.drawImage(src, 0, 0);
  sctx.globalCompositeOperation = 'source-in';
  sctx.fillStyle = color;
  sctx.fillRect(0, 0, s.width, s.height);
  ctx.drawImage(s, 0, 1); ctx.drawImage(s, 2, 1); ctx.drawImage(s, 1, 0); ctx.drawImage(s, 1, 2);
  ctx.drawImage(src, 1, 1);
  return c;
}

export function silhouette(src, color) {
  const [s, sctx] = makeCanvas(src.width, src.height);
  sctx.drawImage(src, 0, 0);
  sctx.globalCompositeOperation = 'source-in';
  sctx.fillStyle = color;
  sctx.fillRect(0, 0, s.width, s.height);
  return s;
}

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const ease = (t) => t * t * (3 - 2 * t);
