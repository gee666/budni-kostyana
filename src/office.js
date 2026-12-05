// Procedural, animated pixel-art office background for «Будни Костяна».
// Everything is drawn with integer fillRects. Static layers are rendered once,
// the sky/city is cached per quantised time-of-day step, small moving bits per frame.
import { PAL as P, W, H, BAYER4, rng, makeCanvas, rect, px, line, disc, mix, clamp, lerp, hexToRgb, rgbToHex } from './gfx.js';

const fl = Math.floor;
const TAU = Math.PI * 2;

function hash(n) {
  let x = Math.imul((n | 0) ^ 0x2545f491, 0x9e3779b1);
  x ^= x >>> 15; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
const h2 = (a, b) => hash(a * 7919 + b * 104729 + 17);

function lh(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return rgbToHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
}
function u32(hex) {
  const [r, g, b] = hexToRgb(hex);
  return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
}
function scaleHex(hex, k) {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(r * k, g * k, b * k);
}

// ordered-dither overlay of colour c (no base fill), t = density 0..1
function dots(ctx, x, y, w, h, c, t) {
  const lvl = Math.round(clamp(t, 0, 1) * 16);
  if (lvl <= 0) return;
  ctx.fillStyle = c;
  if (lvl >= 16) { ctx.fillRect(x, y, w, h); return; }
  for (let j = 0; j < h; j++) {
    const yy = y + j;
    for (let i = 0; i < w; i++) {
      const xx = x + i;
      if (BAYER4[(yy & 3) * 4 + (xx & 3)] < lvl) ctx.fillRect(xx, yy, 1, 1);
    }
  }
}
// banded vertical gradient overlay: density goes a -> b over h rows
function vdots(ctx, x, y, w, h, c, a, b) {
  for (let j = 0; j < h; j++) dots(ctx, x, y + j, w, 1, c, lerp(a, b, j / Math.max(1, h - 1)));
}

function canvas(w, h, fn) {
  const [c, x] = makeCanvas(w, h);
  fn(x, c);
  return c;
}
function flipped(src) {
  return canvas(src.width, src.height, (x) => { x.translate(src.width, 0); x.scale(-1, 1); x.drawImage(src, 0, 0); });
}
// sprite from rows with a char->colour map
function rows(ctx, x, y, rs, map) {
  for (let j = 0; j < rs.length; j++) {
    const r = rs[j];
    for (let i = 0; i < r.length; i++) {
      const c = map[r[i]];
      if (c) { ctx.fillStyle = c; ctx.fillRect(x + i, y + j, 1, 1); }
    }
  }
}

// ------------------------------------------------------------------ tiny 3x5 font
const GL = {
  A: ['010', '101', '111', '101', '101'], B: ['110', '101', '110', '101', '110'], C: ['011', '100', '100', '100', '011'],
  D: ['110', '101', '101', '101', '110'], E: ['111', '100', '110', '100', '111'], F: ['111', '100', '110', '100', '100'],
  G: ['0111', '1000', '1011', '1001', '0111'], H: ['101', '101', '111', '101', '101'], I: ['111', '010', '010', '010', '111'],
  K: ['101', '101', '110', '101', '101'], L: ['100', '100', '100', '100', '111'], M: ['10001', '11011', '10101', '10001', '10001'],
  N: ['1001', '1101', '1011', '1001', '1001'], O: ['010', '101', '101', '101', '010'], P: ['110', '101', '110', '100', '100'],
  R: ['110', '101', '110', '101', '101'], S: ['011', '100', '010', '001', '110'], T: ['111', '010', '010', '010', '010'],
  U: ['101', '101', '101', '101', '111'], V: ['101', '101', '101', '101', '010'], W: ['10001', '10001', '10101', '11011', '10001'],
  Y: ['101', '101', '010', '010', '010'], Q: ['010', '101', '101', '110', '011'], 0: ['111', '101', '101', '101', '111'],
  3: ['110', '001', '010', '001', '110'], '!': ['1', '1', '1', '0', '1'], '%': ['101', '001', '010', '100', '101'],
};
function textW(s) {
  let w = 0;
  for (const ch of s) w += (GL[ch] ? GL[ch][0].length : 1) + 1;
  return w - 1;
}
function text(ctx, s, x, y, c) {
  ctx.fillStyle = c;
  for (const ch of s) {
    const g = GL[ch];
    if (!g) { x += 2; continue; }
    for (let j = 0; j < 5; j++) for (let i = 0; i < g[j].length; i++) if (g[j][i] === '1') ctx.fillRect(x + i, y + j, 1, 1);
    x += g[0].length + 1;
  }
  return x;
}

// ------------------------------------------------------------------ layout constants
const SX = 210, SY = 36, SW = 346, SH = 100;          // sky/city render region (covers both windows)
const GT = 40, GB = 132;                              // glass top / bottom
const WINS = [{ x0: 214, x1: 342 }, { x0: 410, x1: 552 }];
const LAMPS = [{ x: 186, y: 36 }, { x: 262, y: 42 }, { x: 376, y: 42 }, { x: 482, y: 42 }];
const FLICKER_LAMP = 2;
const CLOCK = { x: 592, y: 58 };
const BEACON = { x: 572, y: 94 };
const FLOOR_Y = 196;

// ------------------------------------------------------------------ time of day keyframes
const KF = [
  { t: 0.00, sky: [mix(P.blue0, P.violet1, 0.35), mix(P.blue1, P.violet3, 0.45), mix(P.rose, P.mist, 0.4), mix(P.amber, P.yellow, 0.55)],
    cloud: [mix(P.white, P.yellow, 0.2), mix(P.mist, P.rose, 0.3), mix(P.fog, P.plum, 0.35)],
    far: mix(P.fog, P.rose, 0.35), near: mix(P.slate, P.violet1, 0.25), edge: mix(P.amber, P.white, 0.3), win: mix(P.steel, P.rose, 0.3),
    sun: P.yellow, amb: '#f2e4dc', light: 0.75, stars: 0, lit: 0.12 },
  { t: 0.12, sky: [mix(P.blue0, P.blue1, 0.3), mix(P.blue1, P.fog, 0.35), mix(P.mist, P.blue1, 0.25), mix(P.mist, P.yellow, 0.25)],
    cloud: [P.white, mix(P.mist, P.rose, 0.12), mix(P.fog, P.violet2, 0.25)],
    far: mix(P.fog, P.blue1, 0.2), near: mix(P.steel, P.slate, 0.3), edge: P.mist, win: mix(P.blue1, P.mist, 0.35),
    sun: mix(P.yellow, P.white, 0.4), amb: '#fbf4ee', light: 0.9, stars: 0, lit: 0 },
  { t: 0.25, sky: [P.blue0, mix(P.blue0, P.blue1, 0.6), mix(P.blue1, P.mist, 0.45), mix(P.mist, P.white, 0.4)],
    cloud: [P.white, P.mist, mix(P.fog, P.steel, 0.2)],
    far: mix(P.fog, P.blue1, 0.25), near: P.steel, edge: P.mist, win: mix(P.blue1, P.mist, 0.4),
    sun: P.white, amb: '#ffffff', light: 1, stars: 0, lit: 0 },
  { t: 0.40, sky: [mix(P.blue0, P.violet0, 0.3), mix(P.blue1, P.blue0, 0.25), mix(P.mist, P.amber, 0.25), mix(P.yellow, P.white, 0.3)],
    cloud: [mix(P.white, P.yellow, 0.3), mix(P.mist, P.amber, 0.2), mix(P.fog, P.plum, 0.3)],
    far: mix(P.fog, P.amber, 0.2), near: mix(P.steel, P.plum, 0.2), edge: mix(P.mist, P.amber, 0.4), win: mix(P.blue1, P.amber, 0.3),
    sun: mix(P.yellow, P.white, 0.3), amb: '#fff2e2', light: 0.85, stars: 0, lit: 0.02 },
  { t: 0.50, sky: [P.violet0, P.plum, mix(P.pink, P.rose, 0.5), mix(P.amber, P.yellow, 0.25)],
    cloud: [mix(P.amber, P.yellow, 0.3), mix(P.rose, P.pink, 0.3), P.plum],
    far: mix(P.plum, P.pink, 0.35), near: mix(P.violet0, P.night, 0.35), edge: mix(P.rose, P.amber, 0.5), win: mix(P.plum, P.pink, 0.35),
    sun: mix(P.orange, P.amber, 0.4), amb: '#ffdcc4', light: 0.55, stars: 0, lit: 0.4 },
  { t: 0.58, sky: [P.navy, P.violet0, P.plum, mix(P.pink, P.plum, 0.35)],
    cloud: [mix(P.pink, P.plum, 0.45), mix(P.plum, P.violet0, 0.5), P.violet0],
    far: mix(P.violet0, P.plum, 0.45), near: mix(P.night, P.navy, 0.5), edge: mix(P.plum, P.violet1, 0.4), win: P.night,
    sun: P.red2, amb: '#b8acd8', light: 0.3, stars: 0.35, lit: 0.75 },
  { t: 0.68, sky: [P.ink, P.navy, mix(P.navy, P.night, 0.6), mix(P.night, P.violet0, 0.55)],
    cloud: [mix(P.night, P.slate, 0.55), P.night, mix(P.navy, P.night, 0.4)],
    far: mix(P.navy, P.violet0, 0.45), near: mix(P.ink, P.navy, 0.45), edge: P.night, win: mix(P.navy, P.ink, 0.3),
    sun: P.red2, amb: '#8c92c8', light: 0.1, stars: 1, lit: 1 },
  { t: 0.85, sky: [P.ink, P.navy, mix(P.navy, P.night, 0.5), mix(P.night, P.violet0, 0.4)],
    cloud: [mix(P.night, P.slate, 0.45), P.night, mix(P.navy, P.night, 0.4)],
    far: mix(P.navy, P.violet0, 0.4), near: mix(P.ink, P.navy, 0.4), edge: P.night, win: mix(P.navy, P.ink, 0.3),
    sun: P.red2, amb: '#888ec4', light: 0.08, stars: 1, lit: 0.55 },
  { t: 0.94, sky: [P.navy, P.night, mix(P.plum, P.night, 0.35), mix(P.rose, P.plum, 0.5)],
    cloud: [mix(P.rose, P.plum, 0.4), P.plum, P.night],
    far: mix(P.night, P.plum, 0.35), near: mix(P.ink, P.night, 0.5), edge: P.plum, win: P.night,
    sun: P.orange, amb: '#b0a6d0', light: 0.35, stars: 0.4, lit: 0.35 },
];
KF.push({ ...KF[0], t: 1 });

function keyAt(d) {
  d = ((d % 1) + 1) % 1;
  let i = 0;
  while (i < KF.length - 2 && KF[i + 1].t <= d) i++;
  const a = KF[i], b = KF[i + 1];
  const u = clamp((d - a.t) / (b.t - a.t), 0, 1);
  const o = { d };
  for (const k in a) {
    if (k === 't') continue;
    const va = a[k], vb = b[k];
    if (Array.isArray(va)) o[k] = va.map((c, j) => lh(c, vb[j], u));
    else if (typeof va === 'string') o[k] = lh(va, vb, u);
    else o[k] = lerp(va, vb, u);
  }
  return o;
}

function sunPos(d) {
  let s = (d + 0.05) / 0.6;
  if (d > 0.9) s = (d - 1 + 0.05) / 0.6;
  const vis = s > -0.05 && s < 1.05;
  const x = lerp(SX + 8, SX + SW - 8, s);
  const y = 134 - Math.pow(Math.sin(Math.PI * clamp(s, 0, 1)), 0.6) * 88;
  return { x: Math.round(x), y: Math.round(y + (s < 0 || s > 1 ? 10 : 0)), vis, s };
}
function moonPos(d) {
  const m = (d - 0.56) / 0.4;
  return { x: Math.round(lerp(SX + 20, SX + SW - 30, m)), y: Math.round(130 - Math.sin(Math.PI * clamp(m, 0, 1)) * 74), vis: m > -0.05 && m < 1.05 };
}

// ------------------------------------------------------------------ people sprites
const HEADS = {
  // profile heads facing right. n beanie, N beanie light, c cuff, h hair, H hair light, d hair dark,
  // s skin, S skin shade, g skin lit by monitor, e eye, b beard, p headphones, P headphone light, k ink, w glint, m mouth
  beard: [
    '...nnnn...',
    '..nNNnnn..',
    '.nNnnnnnn.',
    '.cCCCCcccc',
    '.dsssssss.',
    '.dSsssseg.',
    '.dSsssssgg',
    '.dbsssbbg.',
    '..bbbbbbb.',
    '...bbbbb..',
    '....SS....',
  ],
  bun: [
    'hh........',
    'hHh.hhhh..',
    'hhhhHHhhh.',
    '.hhHhhhhhh',
    '.hhhsssshh',
    '.hhSssseg.',
    '.hhSssssgg',
    '..hsssmg..',
    '..hhssgg..',
    '...hhSS...',
    '....SS....',
  ],
  afro: [
    '...pppp....',
    '..pdhhhp...',
    '.dhHHhhhhd.',
    'dhHhhhhhhhd',
    'dhhhhhhhhhd',
    'dhhPPsssshh',
    'dhPPPskkwk.',
    '.hPPPssssgg',
    '.hhPsssmg..',
    '..hhsssgg..',
    '....SS.....',
  ],
};

const SEAT_W = 30, SEAT_H = 36;
function drawSeated(c, o, pose) {
  const bob = pose.bob || 0;
  // chair back (behind person)
  rect(c, 1, 12, 4, 21, P.ink);
  rect(c, 2, 13, 2, 19, P.night);
  rect(c, 2, 13, 1, 18, P.slate);
  rect(c, 3, 33, 14, 2, P.ink);
  // thighs
  rect(c, 6, 30, 13, 4, o.pants);
  rect(c, 6, 30, 13, 1, o.pantsHi);
  rect(c, 17, 30, 3, 4, o.pants);
  // torso
  const ty = 14 + (pose.lean || 0);
  rect(c, 6, ty, 7, 1, o.shirtHi);
  rect(c, 5, ty + 1, 9, 31 - ty - 1, o.shirt);
  rect(c, 5, ty + 1, 1, 31 - ty - 1, o.shirtHi);
  rect(c, 6, ty + 1, 5, 1, o.shirtHi);
  rect(c, 13, ty + 1, 1, 31 - ty - 1, o.shirtLo);
  rect(c, 6, 28, 7, 2, o.shirtLo);
  // head
  const hd = HEADS[o.head];
  const hx = 4 + (o.hx || 0), hy = ty - hd.length + 1 + bob;
  rows(c, hx, hy, hd, o.map);
  // arm
  const sl = o.shirt, slo = o.shirtLo, sk = o.map.s, skd = o.map.S;
  if (pose.arm === 'sip') {
    rect(c, 9, ty + 2, 3, 6, slo);
    rect(c, 10, ty + 2, 2, 5, sl);
    rect(c, 11, ty - 2, 3, 6, sl);
    rect(c, 13, ty - 2, 1, 6, slo);
    rect(c, 13, ty - 4, 2, 2, sk);
    // mug at mouth
    rect(c, 15, ty - 7 + bob, 4, 5, P.mist);
    rect(c, 15, ty - 7 + bob, 4, 1, P.white);
    rect(c, 15, ty - 5 + bob, 4, 1, P.red1);
    rect(c, 14, ty - 6 + bob, 1, 2, P.fog);
  } else if (pose.arm === 'chin') {
    rect(c, 9, ty + 2, 3, 8, slo);
    rect(c, 10, ty + 2, 2, 7, sl);
    rect(c, 11, ty + 9, 4, 2, sl);
    rect(c, 13, ty + 3, 2, 7, sl);
    rect(c, 14, ty + 3, 1, 7, slo);
    rect(c, 13, ty, 2, 3, sk);
    rect(c, 14, ty + 2, 1, 1, skd);
  } else {
    const f = pose.type || 0;
    rect(c, 9, ty + 2, 3, 9, slo);
    rect(c, 10, ty + 2, 2, 8, sl);
    rect(c, 10, ty + 11, 4, 1, sl);
    rect(c, 11, ty + 12, 4, 1, sl);
    rect(c, 12, ty + 13, 5, 1, sl);
    rect(c, 14, ty + 14, 4, 1, slo);
    const hy2 = ty + 14 + (f === 1 ? 1 : 0);
    rect(c, 18, hy2, 3, 2, sk);
    rect(c, 18, hy2 + 1, 3, 1, skd);
    if (f === 2) px(c, 21, hy2 + 1, sk);
    if (f === 0) px(c, 21, hy2, sk);
  }
}

function headMap(skin, skinD, hair, hairHi, glow, extra = {}) {
  return {
    s: skin, S: skinD, g: mix(skin, glow, 0.35), e: P.ink, h: hair, H: hairHi, d: mix(hair, P.ink, 0.4),
    m: skinD, k: P.ink, w: P.white, ...extra,
  };
}

const MEET_HEADS = {
  bob: [
    '..hhhh..',
    '.hHHhhh.',
    'hHhhhhhh',
    'hhsssshh',
    'hsessesh',
    'hssssssh',
    'hssmmssh',
    'h.SssS.h',
    '...SS...',
  ],
  specs: [
    '.hhhhhh.',
    'hhHHhhhh',
    'hhhhhhhh',
    'hssssssh',
    'Skwkkwks',
    'SssssssS',
    '.ssmmss.',
    '..SssS..',
    '...SS...',
  ],
  kost: [
    '.h.hh.h.',
    'hhhhhhhh',
    'hHhhhHhh',
    'hssssssh',
    'kkkkkkkk',
    'kLekLekS',
    'sbbbbbbs',
    '.bbmmbb.',
    '..bbbb..',
  ],
  kostSleep: [
    '.h.hh.h.',
    'hhhhhhhh',
    'hHhhhHhh',
    'hssssssh',
    'kkkkkkkk',
    'kLLkLLkS',
    'sbbbbbbs',
    '.bbmmbb.',
    '..bbbb..',
  ],
};

// front-facing seated person in the meeting room (above the table). 18x26, head top at y=0..
function drawMeetPerson(c, o, pose) {
  const hy = (pose.headDy || 0);
  // torso
  const tc = o.top, tl = o.topHi, td = o.topLo;
  rect(c, 3, 10, 12, 16, tc);
  rect(c, 4, 9, 10, 1, tc);
  rect(c, 3, 10, 12, 1, tl);
  rect(c, 3, 10, 1, 16, tl);
  rect(c, 14, 10, 1, 16, td);
  rect(c, 3, 23, 12, 3, td);
  if (o.collar) { rect(c, 7, 10, 4, 2, o.collar); }
  if (o.hood) {
    rect(c, 4, 7 + hy, 2, 4, tl);
    rect(c, 12, 7 + hy, 2, 4, td);
    rect(c, 6, 10, 6, 1, td);
    px(c, 7, 12, P.white); px(c, 7, 13, P.white); px(c, 10, 12, P.white); px(c, 10, 13, P.white);
  }
  if (o.phones) {
    // headphones around the neck
    rect(c, 5, 9, 8, 1, P.ink);
    rect(c, 4, 8, 2, 3, o.phones); rect(c, 12, 8, 2, 3, o.phones);
    px(c, 4, 8, P.white);
  }
  // arms
  const arm = pose.arm || 'down';
  if (arm === 'down' || arm === 'right') {
    rect(c, 2, 13, 2, 12, td);
    rect(c, 2, 24, 3, 2, o.map.s);
  }
  if (arm === 'down' || arm === 'left') {
    rect(c, 14, 13, 2, 12, td);
    rect(c, 13, 24, 3, 2, o.map.s);
  }
  if (arm === 'left') {
    // raised hand (viewer left)
    rect(c, 1, 3, 2, 10, tc);
    rect(c, 1, 3, 1, 10, tl);
    rect(c, 1, 0, 2, 3, o.map.s);
  }
  if (arm === 'right') {
    rect(c, 15, 5, 2, 8, tc);
    rect(c, 16, 5, 1, 8, td);
    rect(c, 15, 2, 3, 3, o.map.s);
    px(c, 17, 1, o.map.s);
  }
  if (arm === 'prop') {
    // propping the head on a fist (viewer left), other arm on the table
    rect(c, 2, 11 + hy, 3, 15 - hy, tc);
    rect(c, 2, 11 + hy, 1, 15 - hy, tl);
    rect(c, 2, 8 + hy, 3, 3, o.map.s);
    rect(c, 14, 13, 2, 12, td);
    rect(c, 12, 24, 4, 2, o.map.s);
  }
  rows(c, 5, hy, o.headRows, o.map);
}

// standing presenter, profile facing left. 16x38
function drawPresenter(c, pose) {
  const sk = P.skin2, skd = P.skin1;
  // legs
  rect(c, 7, 24, 3, 12, P.navy); rect(c, 10, 24, 2, 12, mix(P.navy, P.ink, 0.4));
  rect(c, 5, 36, 5, 2, P.ink); rect(c, 10, 36, 3, 2, P.ink);
  // blazer
  rect(c, 6, 10, 7, 15, P.slate);
  rect(c, 6, 10, 1, 15, P.steel);
  rect(c, 12, 10, 1, 15, P.night);
  rect(c, 6, 10, 2, 5, P.white);
  rect(c, 7, 11, 1, 4, P.red2);
  // head facing left
  rows(c, 5, 0, [
    '..hhhhh.',
    '.hhhhHHh',
    '.sshhhhh',
    '.essShhh',
    'sssssShh',
    '.smsssh.',
    '..sssS..',
    '...SS...',
    '...SS...',
  ], { h: P.wood0, H: P.wood1, s: sk, S: skd, e: P.ink, m: skd });
  // arm
  const a = pose.arm;
  if (a === 'point') {
    rect(c, 0, 12, 8, 2, P.slate); rect(c, 0, 13, 8, 1, P.night);
    rect(c, -2 + 2, 11, 1, 1, sk);
    px(c, 0, 12, sk);
  } else if (a === 'up') {
    for (let i = 0; i < 6; i++) { rect(c, 6 - i, 11 - i, 2, 2, P.slate); px(c, 6 - i, 11 - i, P.steel); }
    rect(c, 0, 4, 2, 2, sk); px(c, 0, 3, sk);
  } else {
    rect(c, 8, 12, 3, 10, P.night);
    rect(c, 8, 22, 3, 2, sk);
  }
}

// ------------------------------------------------------------------ main factory
export function createOffice(seed = 1) {
  const R = rng(seed);
  const ri = (a, b) => a + fl(R() * (b - a + 1));
  const pick = (arr) => arr[fl(R() * arr.length)];
  const S = seed * 1013;

  // ================================================================ static back layer
  const bg = canvas(W, H, (b) => {
    // ---------------- ceiling
    rect(b, 0, 0, W, 34, mix(P.wall0, P.ink, 0.35));
    vdots(b, 0, 20, W, 10, P.wall0, 0, 0.9);
    rect(b, 0, 30, W, 3, P.wall1);
    rect(b, 0, 30, W, 1, P.wall0);
    rect(b, 0, 32, W, 1, P.wall2);
    rect(b, 0, 33, W, 1, mix(P.wall1, P.ink, 0.3));
    // ceiling beams (subtle)
    for (let x = 150; x < W; x += 64) { rect(b, x, 20, 6, 10, mix(P.wall0, P.ink, 0.15)); rect(b, x, 29, 6, 1, P.wall1); }
    // duct
    const dy = 21;
    rect(b, 150, dy, W - 150, 7, P.ink);
    rect(b, 150, dy + 1, W - 150, 1, P.fog);
    rect(b, 150, dy + 2, W - 150, 2, P.steel);
    rect(b, 150, dy + 4, W - 150, 1, mix(P.steel, P.slate, 0.5));
    rect(b, 150, dy + 5, W - 150, 1, P.slate);
    for (let x = 170; x < W; x += 46) {
      rect(b, x, dy, 3, 7, P.ink);
      rect(b, x, dy + 1, 1, 4, P.mist);
      px(b, x + 1, dy + 2, P.fog);
    }
    rect(b, 150, dy, 2, 7, P.ink);
    // sprinkler heads
    for (const x of [228, 330, 452, 540]) { rect(b, x, 30, 2, 2, P.fog); px(b, x, 32, P.amber); }

    // ---------------- back wall plaster
    rect(b, 150, 34, W - 150, 158, P.wall2);
    vdots(b, 150, 34, W - 150, 14, P.wall1, 0.85, 0);
    // sparse plaster texture
    for (let i = 0; i < 260; i++) {
      const x = ri(150, W - 1), y = ri(40, 150);
      px(b, x, y, R() < 0.6 ? mix(P.wall2, P.wall1, 0.5) : mix(P.wall2, P.wall3, 0.4));
    }

    // ---------------- kitchen brick wall 150..214
    const mort = mix(P.wall1, P.wood0, 0.45);
    rect(b, 150, 34, 64, 116, mort);
    for (let y = 34, row = 0; y < 150; y += 5, row++) {
      const off = row % 2 ? 0 : 5;
      for (let x = 150 - off; x < 214; x += 10) {
        const x0 = Math.max(150, x), x1 = Math.min(213, x + 8);
        if (x1 <= x0) continue;
        const v = R();
        const bc = v < 0.3 ? mix(P.wood1, P.red0, 0.45) : v < 0.75 ? mix(P.wood1, P.wall1, 0.25) : mix(P.wood1, P.wood2, 0.2);
        rect(b, x0, y, x1 - x0 + 1, 4, bc);
        rect(b, x0, y, x1 - x0 + 1, 1, mix(bc, P.wood2, 0.35));
        rect(b, x0, y + 3, x1 - x0 + 1, 1, mix(bc, P.ink, 0.25));
      }
    }
    vdots(b, 150, 34, 64, 16, mix(P.wall0, P.ink, 0.2), 0.7, 0);
    // corner shadows on the brick niche
    rect(b, 213, 34, 1, 116, mix(P.wall1, P.ink, 0.3));

    // ---------------- lower wall wainscot (wood panels)
    const wy = 150;
    rect(b, 150, wy, W - 150, 42, P.wood1);
    rect(b, 150, wy, W - 150, 1, P.wood3);
    rect(b, 150, wy + 1, W - 150, 2, P.wood2);
    rect(b, 150, wy + 3, W - 150, 1, P.wood0);
    for (let x = 158; x < W; x += 22) {
      rect(b, x, wy + 6, 18, 30, mix(P.wood1, P.wood0, 0.25));
      rect(b, x, wy + 6, 18, 1, P.wood0);
      rect(b, x, wy + 6, 1, 30, P.wood0);
      rect(b, x, wy + 35, 18, 1, P.wood2);
      rect(b, x + 17, wy + 6, 1, 30, mix(P.wood1, P.wood2, 0.5));
    }
    rect(b, 150, 188, W - 150, 4, P.wood0);
    rect(b, 150, 188, W - 150, 1, mix(P.wood0, P.wood1, 0.5));
    // power sockets
    for (const x of [236, 330, 470, 600]) {
      rect(b, x, 180, 6, 5, P.mist); rect(b, x + 5, 180, 1, 5, P.fog); px(b, x + 2, 182, P.ink); px(b, x + 3, 182, P.ink);
    }

    // ---------------- windows
    for (const wn of WINS) {
      const { x0, x1 } = wn, w = x1 - x0;
      rect(b, x0, 36, w, 100, P.ink);
      rect(b, x0 + 1, 37, w - 2, 98, P.slate);
      rect(b, x0 + 1, 37, w - 2, 1, P.fog);
      rect(b, x0 + 1, 37, 1, 98, P.steel);
      rect(b, x1 - 2, 37, 1, 98, P.night);
      b.clearRect(x0 + 4, GT, w - 8, GB - GT);
      // inner lip
      rect(b, x0 + 3, GT - 1, w - 6, 1, P.ink);
      rect(b, x0 + 3, GT - 1, 1, GB - GT + 1, P.ink);
      rect(b, x1 - 4, GT - 1, 1, GB - GT + 1, P.night);
      // mullions
      const iw = w - 8, n = 3, pw = (iw - 3 * (n - 1)) / n;
      wn.panes = [];
      for (let i = 0; i < n; i++) {
        const pa = Math.round(x0 + 4 + i * (pw + 3)), pb = Math.round(x0 + 4 + i * (pw + 3) + pw);
        wn.panes.push([pa, pb]);
        if (i < n - 1) {
          rect(b, pb, GT, 3, GB - GT, P.slate);
          rect(b, pb, GT, 1, GB - GT, P.steel);
          rect(b, pb + 2, GT, 1, GB - GT, P.ink);
        }
        // latch
        const cx = fl((pa + pb) / 2);
        rect(b, cx - 2, GB - 4, 5, 2, P.fog); rect(b, cx - 2, GB - 3, 5, 1, P.steel);
      }
      // transom
      rect(b, x0 + 4, 60, w - 8, 3, P.slate);
      rect(b, x0 + 4, 60, w - 8, 1, P.fog);
      rect(b, x0 + 4, 62, w - 8, 1, P.ink);
      // bottom lip
      rect(b, x0 + 4, GB, w - 8, 1, P.steel);
      // sill
      rect(b, x0 - 3, 136, w + 6, 1, P.wood3);
      rect(b, x0 - 3, 137, w + 6, 2, P.wood2);
      rect(b, x0 - 3, 139, w + 6, 1, P.wood1);
      rect(b, x0 - 3, 140, w + 6, 1, P.wood0);
      vdots(b, x0 - 2, 141, w + 4, 4, mix(P.wall1, P.ink, 0.2), 0.7, 0.1);
      // radiator under the window
      const ry = 142;
      for (let x = x0 + 6; x < x1 - 8; x += 4) {
        rect(b, x, ry, 3, 8, P.fog);
        rect(b, x, ry, 1, 8, P.mist);
        rect(b, x + 2, ry, 1, 8, P.steel);
      }
      rect(b, x0 + 6, ry + 7, w - 14, 1, P.steel);
    }

    // ---------------- right wall: clock face, sign, beacon base
    // clock shadow + face
    disc(b, CLOCK.x + 2, CLOCK.y + 2, 16, mix(P.wall2, P.ink, 0.35));
    disc(b, CLOCK.x, CLOCK.y, 16, P.ink);
    disc(b, CLOCK.x, CLOCK.y, 15, P.wood1);
    disc(b, CLOCK.x - 1, CLOCK.y - 1, 13, P.wood2);
    disc(b, CLOCK.x, CLOCK.y, 13, P.wood1);
    disc(b, CLOCK.x, CLOCK.y, 12, P.white);
    // face shading lower right
    for (let y = -12; y <= 12; y++) for (let x = -12; x <= 12; x++) {
      const d2 = x * x + y * y;
      if (d2 <= 12 * 12 + 9 && x + y > 9 && BAYER4[((CLOCK.y + y) & 3) * 4 + ((CLOCK.x + x) & 3)] < 7) px(b, CLOCK.x + x, CLOCK.y + y, P.mist);
    }
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU;
      const sx = Math.sin(a), cy = -Math.cos(a);
      const big = i % 3 === 0;
      px(b, CLOCK.x + Math.round(sx * 10.5), CLOCK.y + Math.round(cy * 10.5), big ? P.ink : P.steel);
      if (big) px(b, CLOCK.x + Math.round(sx * 9.2), CLOCK.y + Math.round(cy * 9.2), P.ink);
    }
    px(b, CLOCK.x - 9, CLOCK.y - 11, P.wood3); px(b, CLOCK.x - 11, CLOCK.y - 9, P.wood3); px(b, CLOCK.x - 10, CLOCK.y - 10, P.wood3);
    // "days since incident" sign
    {
      const x = 604, y = 84;
      rect(b, x + 1, y + 1, 26, 22, mix(P.wall2, P.ink, 0.35));
      rect(b, x, y, 26, 22, P.ink);
      rect(b, x + 1, y + 1, 24, 20, P.mist);
      rect(b, x + 1, y + 1, 24, 1, P.white);
      rect(b, x + 1, y + 1, 24, 6, P.red1);
      text(b, 'DAYS', x + 6, y + 2, P.white);
      rect(b, x + 1, y + 20, 24, 1, P.fog);
      // digit box (digit itself is dynamic)
      rect(b, x + 8, y + 9, 10, 10, P.white);
      rect(b, x + 8, y + 9, 10, 1, P.fog);
      // screws
      px(b, x + 2, y + 18, P.steel); px(b, x + 23, y + 18, P.steel);
    }
    // beacon bracket
    {
      const { x, y } = BEACON;
      rect(b, x - 7, y + 10, 14, 3, P.ink);
      rect(b, x - 6, y + 10, 12, 1, P.steel);
      rect(b, x - 1, y + 13, 3, 3, P.ink);
      rect(b, x - 6, y + 13, 1, 2, P.ink); rect(b, x + 5, y + 13, 1, 2, P.ink);
      // cable down to the rack
      for (let yy = y + 16; yy < 110; yy++) px(b, x + 4 + ((yy >> 2) & 1), yy, P.ink);
      // base
      rect(b, x - 6, y + 6, 12, 4, P.ink);
      rect(b, x - 5, y + 6, 10, 1, P.steel);
      rect(b, x - 5, y + 7, 10, 2, P.slate);
    }

    // ---------------- kanban board (pillar 342..410)
    {
      const x = 346, y = 52, w = 60, h = 60;
      rect(b, x + 2, y + 2, w, h, mix(P.wall2, P.ink, 0.35));
      rect(b, x, y, w, h, P.ink);
      rect(b, x + 1, y + 1, w - 2, h - 2, P.fog);
      rect(b, x + 1, y + 1, w - 2, 1, P.mist);
      rect(b, x + 1, y + 1, 1, h - 2, P.mist);
      rect(b, x + 2, y + 2, w - 4, h - 4, P.white);
      vdots(b, x + 2, y + h - 14, w - 4, 12, P.mist, 0, 0.6);
      // headers
      text(b, 'TODO', x + 3, y + 4, P.slate);
      text(b, 'WIP', x + 24, y + 4, P.slate);
      text(b, 'DONE', x + 42, y + 4, P.slate);
      rect(b, x + 3, y + 10, w - 6, 1, P.fog);
      rect(b, x + 20, y + 4, 1, h - 8, P.mist);
      rect(b, x + 39, y + 4, 1, h - 8, P.mist);
      // a doodled arrow & smiley in the done column
      line(b, x + 43, y + 46, x + 54, y + 46, P.blue1);
      px(b, x + 53, y + 45, P.blue1); px(b, x + 53, y + 47, P.blue1);
      // marker tray
      rect(b, x + 6, y + h, w - 12, 2, P.steel);
      rect(b, x + 6, y + h, w - 12, 1, P.fog);
      rect(b, x + 12, y + h - 1, 6, 1, P.red2); px(b, x + 12, y + h - 1, P.ink);
      rect(b, x + 22, y + h - 1, 6, 1, P.blue1); px(b, x + 22, y + h - 1, P.ink);
      rect(b, x + 40, y + h - 2, 7, 2, P.wood2); rect(b, x + 40, y + h - 2, 7, 1, P.wood3);
    }

    // ---------------- motivational poster (on bricks)
    {
      const x = 160, y = 46, w = 44, h = 50;
      rect(b, x + 2, y + 2, w, h, mix(mort, P.ink, 0.45));
      rect(b, x, y, w, h, P.ink);
      rect(b, x + 1, y + 1, w - 2, h - 2, P.wood0);
      const ix = x + 2, iy = y + 2, iw = w - 4;
      // sky
      rect(b, ix, iy, iw, 30, mix(P.cyan, P.mist, 0.55));
      vdots(b, ix, iy, iw, 14, mix(P.blue1, P.mist, 0.3), 0.9, 0);
      disc(b, ix + 30, iy + 8, 4, P.yellow);
      rect(b, ix + 4, iy + 6, 9, 2, P.white); rect(b, ix + 6, iy + 5, 5, 1, P.white);
      // mountains
      for (let i = 0; i < iw; i++) {
        const mh = Math.max(0, 12 - Math.abs(i - 12) * 0.9) + Math.max(0, 8 - Math.abs(i - 30) * 0.7);
        if (mh > 0) rect(b, ix + i, iy + 30 - fl(mh), 1, fl(mh), i < 12 || (i > 21 && i < 30) ? P.violet2 : P.violet1);
      }
      // ground
      rect(b, ix, iy + 28, iw, 6, P.green2);
      rect(b, ix, iy + 28, iw, 1, P.green3);
      // snail
      const sx = ix + 16, sy = iy + 20;
      rect(b, sx + 1, sy + 7, 14, 2, P.lime);
      rect(b, sx + 1, sy + 8, 14, 1, P.green3);
      rect(b, sx + 14, sy + 4, 2, 4, P.lime);
      px(b, sx + 14, sy + 2, P.lime); px(b, sx + 14, sy + 3, P.lime); px(b, sx + 16, sy + 2, P.lime); px(b, sx + 16, sy + 3, P.lime);
      px(b, sx + 14, sy + 1, P.ink); px(b, sx + 16, sy + 1, P.ink);
      disc(b, sx + 7, sy + 4, 4, P.wood1);
      disc(b, sx + 7, sy + 4, 3, P.amber);
      rect(b, sx + 6, sy + 3, 3, 3, P.wood2); px(b, sx + 7, sy + 4, P.amber); px(b, sx + 5, sy + 2, P.yellow);
      // speed lines
      rect(b, ix + 2, sy + 3, 6, 1, P.white); rect(b, ix + 4, sy + 6, 7, 1, P.white); rect(b, ix + 1, sy + 9, 5, 1, P.white);
      // title band
      rect(b, ix, iy + 34, iw, h - 38, P.ink);
      text(b, 'MOVE FAST', ix + Math.round((iw - textW('MOVE FAST')) / 2), iy + 37, P.yellow);
      // tape
      rect(b, x - 1, y - 1, 4, 2, mix(P.mist, P.yellow, 0.2)); rect(b, x + w - 3, y - 1, 4, 2, mix(P.mist, P.yellow, 0.2));
    }
    // shelf with mugs above coffee machine
    {
      const y = 104;
      rect(b, 176, y, 38, 2, P.wood2); rect(b, 176, y, 38, 1, P.wood3); rect(b, 176, y + 2, 38, 1, P.wood0);
      rect(b, 180, y + 3, 1, 3, P.ink); rect(b, 208, y + 3, 1, 3, P.ink);
      const mugs = [P.red2, P.cyan, P.mist, P.green3];
      mugs.forEach((c, i) => {
        const x = 179 + i * 8;
        rect(b, x, y - 5, 5, 5, c); rect(b, x, y - 5, 5, 1, mix(c, P.white, 0.4)); rect(b, x + 4, y - 4, 1, 4, mix(c, P.ink, 0.35));
        rect(b, x + 5, y - 4, 1, 2, mix(c, P.ink, 0.2));
      });
      // jar of cookies
      rect(b, 211, y - 7, 3, 7, mix(P.mist, P.cyan, 0.2));
    }

    // ---------------- counter + coffee machine
    {
      rect(b, 174, 148, 40, 44, P.wood1);
      rect(b, 174, 148, 40, 1, P.wood3);
      rect(b, 174, 149, 40, 2, P.wood2);
      rect(b, 174, 151, 40, 1, P.wood0);
      for (let x = 176; x < 212; x += 12) {
        rect(b, x, 154, 11, 34, mix(P.wood1, P.wood0, 0.2)); rect(b, x, 154, 11, 1, P.wood0); rect(b, x + 10, 154, 1, 34, P.wood2);
        rect(b, x + 4, 158, 3, 1, P.fog);
      }
      // machine
      const x = 180, y = 116;
      rect(b, x + 2, y + 2, 24, 32, mix(mort, P.ink, 0.45));
      rect(b, x, y, 24, 32, P.ink);
      rect(b, x + 1, y + 1, 22, 30, P.steel);
      rect(b, x + 1, y + 1, 22, 1, P.mist);
      rect(b, x + 1, y + 1, 1, 30, P.fog);
      rect(b, x + 22, y + 1, 1, 30, P.slate);
      rect(b, x + 3, y + 4, 18, 7, P.ink);
      rect(b, x + 4, y + 5, 9, 5, P.green0);
      rect(b, x + 15, y + 6, 2, 2, P.fog); rect(b, x + 18, y + 6, 2, 2, P.fog);
      // niche
      rect(b, x + 4, y + 13, 16, 16, P.night);
      rect(b, x + 4, y + 13, 16, 1, P.ink);
      rect(b, x + 10, y + 13, 4, 3, P.fog); rect(b, x + 11, y + 16, 2, 1, P.steel);
      rect(b, x + 4, y + 27, 16, 2, P.slate); rect(b, x + 4, y + 27, 16, 1, P.fog);
      // cup in niche
      rect(b, x + 9, y + 22, 6, 5, P.white); rect(b, x + 14, y + 22, 1, 5, P.mist); rect(b, x + 15, y + 23, 1, 2, P.mist);
      rect(b, x + 9, y + 22, 6, 1, mix(P.wood1, P.wood0, 0.5));
      // cups on top
      rect(b, x + 3, y - 3, 4, 3, P.white); rect(b, x + 8, y - 3, 4, 3, P.rose); rect(b, x + 8, y - 6, 4, 3, P.white);
      // mug on counter
      rect(b, 206, 143, 5, 5, P.amber); rect(b, 206, 143, 5, 1, P.yellow); rect(b, 211, 144, 1, 2, P.wood2);
      rect(b, 206, 143, 5, 1, P.wood0);
    }

    // ---------------- water cooler 152..174
    {
      const x = 154;
      // bottle
      rect(b, x + 2, 104, 14, 20, P.ink);
      rect(b, x + 1, 106, 16, 16, P.ink);
      rect(b, x + 3, 105, 12, 18, mix(P.blue1, P.cyan, 0.25));
      rect(b, x + 2, 107, 14, 14, mix(P.blue1, P.cyan, 0.25));
      rect(b, x + 2, 107, 14, 3, mix(P.mist, P.blue1, 0.35));
      rect(b, x + 3, 105, 12, 2, mix(P.mist, P.blue1, 0.35));
      rect(b, x + 2, 110, 14, 1, P.cyan);
      rect(b, x + 13, 110, 3, 12, P.blue1);
      rect(b, x + 3, 120, 12, 2, P.blue0);
      rect(b, x + 3, 108, 1, 12, P.white);
      rect(b, x + 2, 114, 14, 1, mix(P.blue1, P.blue0, 0.5)); rect(b, x + 2, 118, 14, 1, mix(P.blue1, P.blue0, 0.5));
      rect(b, x + 6, 123, 6, 3, P.blue0);
      // body
      rect(b, x, 126, 18, 50, P.ink);
      rect(b, x + 1, 127, 16, 49, P.mist);
      rect(b, x + 1, 127, 16, 1, P.white);
      rect(b, x + 15, 128, 2, 48, P.fog);
      rect(b, x + 3, 134, 12, 12, P.fog);
      rect(b, x + 3, 134, 12, 1, P.steel);
      rect(b, x + 5, 135, 2, 3, P.red2); rect(b, x + 11, 135, 2, 3, P.blue1);
      rect(b, x + 3, 144, 12, 2, P.steel);
      rect(b, x + 3, 150, 12, 1, P.fog); rect(b, x + 3, 160, 12, 1, P.fog);
      // paper cups
      rect(b, x - 3, 128, 3, 14, P.white); rect(b, x - 3, 128, 1, 14, P.mist);
      for (let y = 130; y < 142; y += 3) px(b, x - 2, y, P.mist);
    }

    // ---------------- printer cabinet
    {
      const x = 304, y = 156;
      rect(b, x, y, 30, 36, P.ink);
      rect(b, x + 1, y + 1, 28, 35, P.steel);
      rect(b, x + 1, y + 1, 28, 1, P.fog);
      for (let k = 0; k < 3; k++) {
        const yy = y + 4 + k * 11;
        rect(b, x + 3, yy, 24, 9, mix(P.steel, P.slate, 0.3)); rect(b, x + 3, yy, 24, 1, P.slate);
        rect(b, x + 12, yy + 3, 6, 2, P.mist); rect(b, x + 12, yy + 4, 6, 1, P.fog);
      }
      // printer
      const py = 145;
      rect(b, x + 2, py, 26, 11, P.ink);
      rect(b, x + 3, py + 1, 24, 9, P.mist);
      rect(b, x + 3, py + 1, 24, 1, P.white);
      rect(b, x + 3, py + 8, 24, 2, P.fog);
      rect(b, x + 6, py + 4, 16, 2, P.ink);
      rect(b, x + 7, py - 3, 14, 3, P.white); rect(b, x + 7, py - 3, 14, 1, P.mist);
      rect(b, x + 23, py + 3, 2, 1, P.steel);
    }

    // ---------------- right of meeting room: wall corner shadow
    rect(b, 150, 34, 2, 116, mix(mort, P.ink, 0.5));
    rect(b, 152, 34, 1, 116, mix(mort, P.ink, 0.25));

    // ---------------- meeting room front (0..150)
    {
      rect(b, 0, 20, 150, 18, P.night);
      rect(b, 0, 20, 150, 4, mix(P.wall0, P.ink, 0.35));
      rect(b, 0, 24, 150, 1, P.slate);
      rect(b, 0, 37, 150, 1, P.ink);
      // sign box (letters drawn per frame)
      rect(b, 36, 26, 66, 10, P.ink);
      rect(b, 37, 27, 64, 8, mix(P.navy, P.ink, 0.4));
      rect(b, 37, 27, 64, 1, P.night);
      // lamp socket
      rect(b, 105, 28, 6, 6, P.ink);
      // frame
      rect(b, 0, 38, 150, 3, P.steel);
      rect(b, 0, 38, 150, 1, P.mist);
      rect(b, 0, 40, 150, 1, P.slate);
      rect(b, 0, 38, 3, 134, P.steel); rect(b, 0, 38, 1, 134, P.fog); rect(b, 2, 41, 1, 131, P.slate);
      rect(b, 118, 38, 3, 134, P.steel); rect(b, 118, 38, 1, 134, P.mist); rect(b, 120, 41, 1, 131, P.slate);
      rect(b, 147, 38, 3, 134, P.steel); rect(b, 147, 38, 1, 134, P.mist); rect(b, 149, 41, 1, 131, P.ink);
      b.clearRect(3, 41, 115, 127);
      b.clearRect(121, 41, 26, 127);
      // door leaf
      rect(b, 121, 41, 1, 127, P.slate);
      rect(b, 146, 41, 1, 127, P.slate);
      rect(b, 121, 41, 26, 2, P.slate);
      rect(b, 121, 164, 26, 4, P.slate); rect(b, 121, 164, 26, 1, P.fog);
      // handle
      rect(b, 141, 96, 3, 26, P.ink); rect(b, 141, 97, 2, 24, P.mist); rect(b, 141, 97, 1, 24, P.white);
      rect(b, 144, 100, 2, 2, P.ink); rect(b, 144, 116, 2, 2, P.ink);
      // bottom rail and kick panel
      rect(b, 0, 168, 150, 4, P.steel); rect(b, 0, 168, 150, 1, P.mist);
      rect(b, 0, 172, 150, 20, P.night); rect(b, 0, 172, 150, 1, P.ink);
      rect(b, 0, 188, 150, 4, P.wood0);
    }

    // ---------------- floor: long planks, depth shading stepped per plank row (no noisy dither)
    rect(b, 0, 192, W, 4, P.wood0);
    rect(b, 0, 192, W, 1, mix(P.wood0, P.wood2, 0.3));
    const darkAt = (y) => (y < 246 ? 0.42 - (y - FLOOR_Y) * 0.004 : y < 254 ? 0.3 : y < 262 ? 0.14 : y > 292 ? 0.1 : 0.04);
    let y = FLOOR_Y;
    while (y < H) {
      const h = Math.round(4 + (y - FLOOR_Y) * 0.05);
      const dk = Math.round(darkAt(y) * 16) / 16;
      const F0 = mix(mix(P.wood0, P.ink, 0.3), P.ink, dk);
      const F1 = mix(mix(P.wood0, P.wood1, 0.45), P.ink, dk);
      const F1b = mix(mix(P.wood0, P.wood1, 0.56), P.ink, dk);
      const F2 = mix(mix(P.wood1, P.wood2, 0.15), P.ink, dk);
      rect(b, 0, y, W, 1, F0);
      let x = -ri(0, 60);
      while (x < W) {
        const len = ri(56, 110);
        const c = R() < 0.5 ? F1 : F1b;
        rect(b, x, y + 1, len, h - 1, c);
        rect(b, x, y + 1, len, 1, F2);
        if (R() < 0.5 && h > 4) rect(b, x + ri(6, len - 20), y + ri(2, h - 2), ri(4, 12), 1, mix(c, P.wood0, 0.3));
        rect(b, x + len - 1, y + 1, 1, h - 1, F0);
        x += len;
      }
      y += h;
    }
    // contact shadow right under the conveyor line
    rect(b, 0, 246, W, 2, mix(P.wood0, P.ink, 0.55));
    dots(b, 0, 248, W, 1, mix(P.wood0, P.ink, 0.55), 0.5);
  });

  // ---------------- floor reflection overlay (windows) and lamp pools
  const floorRefl = canvas(W, H, (c) => {
    for (const wn of WINS) {
      for (const [pa, pb] of wn.panes) {
        for (let y = 250; y < 300; y++) {
          const k = Math.round((1 - (y - 250) / 50) * 4) / 4;
          if (k <= 0) continue;
          c.fillStyle = `rgba(192,203,220,${(0.22 * k).toFixed(3)})`;
          c.fillRect(pa + 4, y, pb - pa - 8, 1);
          c.fillStyle = `rgba(244,244,244,${(0.45 * k).toFixed(3)})`;
          c.fillRect(pa + 7, y, 2, 1);
          c.fillRect(pa + 12, y, 1, 1);
        }
      }
    }
  });

  // ---------------- glass overlays (reflections)
  const glassWin = canvas(W, H, (c) => {
    for (const wn of WINS) {
      wn.panes.forEach(([pa, pb], i) => {
        const pw = pb - pa;
        for (let y = GT; y < GB; y++) {
          const o1 = pa + 6 + i * 5 + (GB - y) * 0.7;
          const o2 = o1 + 7;
          const clipR = (x, w) => { const a = Math.max(pa, x), bb = Math.min(pb, x + w); if (bb > a) rect(c, a, y, bb - a, 1, P.white); };
          clipR(Math.round(o1 - pw * 0.9), 5);
          clipR(Math.round(o2 - pw * 0.9), 1);
        }
        rect(c, pa, GT, pw, 1, P.white);
        rect(c, pa, GT, 1, 20, P.white);
      });
    }
  });
  const glassMeet = canvas(150, 172, (c) => {
    for (const [pa, pb] of [[3, 118], [122, 146]]) {
      for (let y = 41; y < 168; y++) {
        for (const [off, w] of [[10, 6], [19, 2], [70, 4], [77, 1]]) {
          const x = Math.round(pa + off + (168 - y) * 0.55 - 60);
          const a = Math.max(pa, x), bb = Math.min(pb, x + w);
          if (bb > a) rect(c, a, y, bb - a, 1, P.white);
        }
      }
      // frosted manifestation band
      for (let y = 72; y < 79; y++) for (let x = pa; x < pb; x++) if ((x + y) % 2 === 0 && (y === 72 || y === 78 || (x % 4 === 0))) px(c, x, y, P.white);
    }
  });

  // ================================================================ meeting interior
  const meetOn = canvas(150, 172, (c) => {
    const wallc = mix(P.wall2, P.amber, 0.12);
    rect(c, 0, 38, 150, 134, wallc);
    vdots(c, 0, 41, 150, 30, mix(P.wall3, P.amber, 0.15), 0.7, 0);
    // chair rail and darker lower wall
    rect(c, 0, 118, 150, 46, mix(wallc, P.plum, 0.25));
    dots(c, 0, 117, 150, 1, mix(wallc, P.plum, 0.25), 0.5);
    rect(c, 0, 116, 150, 1, mix(P.wood2, wallc, 0.3));
    // ceiling light strip
    rect(c, 20, 41, 90, 3, P.ink); rect(c, 21, 42, 88, 1, mix(P.yellow, P.white, 0.6));
    // wall pennants / framed photo
    rect(c, 70, 58, 30, 22, P.ink); rect(c, 71, 59, 28, 20, P.wood2);
    rect(c, 72, 60, 26, 18, mix(P.blue1, P.mist, 0.5));
    for (let i = 0; i < 26; i++) { const mh = Math.max(0, 10 - Math.abs(i - 13) * 1.2); if (mh) rect(c, 72 + i, 78 - fl(mh), 1, fl(mh), P.violet1); }
    rect(c, 82, 66, 2, 6, P.white); rect(c, 84, 66, 3, 2, P.red2);
    // second frame: pie of "values"
    rect(c, 104, 60, 12, 14, P.ink); rect(c, 105, 61, 10, 12, P.mist); disc(c, 110, 67, 3, P.cyan); rect(c, 110, 64, 3, 3, P.amber);
    // screen bezel
    rect(c, 7, 93, 52, 33, P.ink);
    rect(c, 8, 94, 50, 31, P.night);
    rect(c, 30, 126, 6, 2, P.ink);
    // credenza under the screen
    rect(c, 4, 150, 56, 18, P.wood1); rect(c, 4, 150, 56, 1, P.wood3); rect(c, 4, 151, 56, 1, P.wood2);
    rect(c, 31, 152, 1, 16, P.wood0);
    // plant on credenza
    rect(c, 8, 142, 7, 8, P.wood2); rect(c, 8, 142, 7, 1, P.wood3);
    for (const [dx, dy] of [[-3, -8], [0, -12], [3, -9], [5, -5], [-4, -4]]) { line(c, 11, 141, 11 + dx, 141 + dy, P.green1); disc(c, 11 + dx, 141 + dy, 1, P.green2); }
    // baseboard + floor
    rect(c, 0, 164, 150, 4, P.wood0);
    // chairs (backs)
    for (const cx of [86, 108, 132]) {
      rect(c, cx - 7, 128, 14, 22, P.ink);
      rect(c, cx - 6, 129, 12, 20, P.night);
      rect(c, cx - 6, 129, 12, 1, P.slate);
      rect(c, cx - 6, 129, 1, 20, P.slate);
    }
  });
  const meetOff = canvas(150, 172, (c) => {
    c.drawImage(meetOn, 0, 0);
    c.globalCompositeOperation = 'multiply';
    c.fillStyle = '#4a4878';
    c.fillRect(0, 0, 150, 172);
    c.globalCompositeOperation = 'source-over';
    rect(c, 21, 42, 88, 1, P.slate);
    rect(c, 8, 94, 50, 31, mix(P.ink, P.navy, 0.5));
  });
  const meetTable = canvas(150, 172, (c) => {
    rect(c, 74, 147, 74, 1, P.wood3);
    rect(c, 74, 148, 74, 2, P.wood2);
    rect(c, 74, 150, 74, 3, P.wood1);
    rect(c, 74, 153, 74, 1, P.wood0);
    rect(c, 78, 154, 3, 14, P.wood0); rect(c, 141, 154, 3, 14, P.wood0);
    // items on table: laptops (backs), cups
    rect(c, 80, 140, 12, 7, P.fog); rect(c, 80, 140, 12, 1, P.mist); rect(c, 85, 142, 2, 2, P.white);
    rect(c, 100, 141, 11, 6, P.slate); rect(c, 100, 141, 11, 1, P.steel); px(c, 105, 143, P.cyan);
    rect(c, 118, 143, 3, 4, P.white); rect(c, 118, 143, 3, 1, P.wood0);
    // speakerphone
    rect(c, 126, 145, 9, 2, P.ink); rect(c, 128, 144, 5, 1, P.ink); px(c, 130, 144, P.green3);
  });
  const meetTableDim = canvas(150, 172, (c) => {
    c.drawImage(meetTable, 0, 0);
    c.globalCompositeOperation = 'source-atop';
    c.globalAlpha = 0.62;
    c.fillStyle = P.ink;
    c.fillRect(0, 0, 150, 172);
  });

  const MP = {
    A: { top: P.blue1, topHi: mix(P.blue1, P.cyan, 0.4), topLo: P.blue0, collar: P.white, headRows: MEET_HEADS.bob,
      map: { h: P.amber, H: P.yellow, s: P.skin3, S: P.skin2, e: P.ink, m: P.skin1 } },
    B: { top: P.green2, topHi: P.green3, topLo: P.green1, collar: P.green1, headRows: MEET_HEADS.specs,
      map: { h: P.ink, H: P.night, s: P.skin1, S: P.skin0, e: P.ink, m: P.skin0, k: P.ink, w: P.white } },
    K: { top: P.orange, topHi: P.amber, topLo: '#b5501f', hood: true, phones: P.cyan, headRows: MEET_HEADS.kost,
      map: { h: P.wood0, H: P.wood1, s: P.skin2, S: P.skin1, e: P.ink, m: P.skin1, k: P.ink, w: P.white, b: P.wood0, L: mix(P.skin2, P.mist, 0.5) } },
  };
  const spriteCache = new Map();
  function cached(key, w, h, fn) {
    let s = spriteCache.get(key);
    if (!s) { s = canvas(w, h, fn); spriteCache.set(key, s); }
    return s;
  }

  // ================================================================ coworkers
  const CO = [
    { id: 'beard', x: 226, flip: false, mon: 254, screen: 'code', glow: P.cyan,
      o: { head: 'beard', hx: 0, pants: P.night, pantsHi: P.slate, shirt: mix(P.blue0, P.blue1, 0.35), shirtHi: mix(P.blue1, P.mist, 0.15), shirtLo: mix(P.blue0, P.ink, 0.3) },
      map: headMap(P.skin2, P.skin1, P.wood1, P.wood2, P.cyan, { n: P.green2, N: P.green3, c: P.green1, C: P.green2, b: P.wood1, d: P.wood0 }) },
    { id: 'bun', x: 378, flip: true, mon: 350, screen: 'chart', glow: P.amber,
      o: { head: 'bun', hx: 0, pants: P.ink, pantsHi: P.night, shirt: P.violet1, shirtHi: P.violet2, shirtLo: P.violet0 },
      map: headMap(P.skin1, P.skin0, P.ink, P.night, P.amber, { h: mix(P.ink, P.navy, 0.3), H: P.slate }) },
    { id: 'afro', x: 442, flip: false, mon: 470, screen: 'term', glow: P.green3,
      o: { head: 'afro', hx: -1, pants: P.navy, pantsHi: P.night, shirt: P.pink, shirtHi: P.rose, shirtLo: P.plum },
      map: headMap(P.skin0, mix(P.skin0, P.wood0, 0.5), P.wood0, P.wood1, P.green3, { d: P.ink, p: P.red1, P: P.red2 }) },
  ];
  for (const cw of CO) cw.o.map = cw.map;
  function coSprite(cw, pose) {
    const key = cw.id + JSON.stringify(pose);
    let s = spriteCache.get(key);
    if (!s) {
      s = canvas(SEAT_W, SEAT_H, (c) => drawSeated(c, cw.o, pose));
      if (cw.flip) s = flipped(s);
      spriteCache.set(key, s);
    }
    return s;
  }

  // desks / monitors / desk props (drawn over coworkers)
  const front = canvas(W, H, (c) => {
    const desk = (x0, x1) => {
      rect(c, x0, 168, x1 - x0, 1, P.wood3);
      rect(c, x0, 169, x1 - x0, 2, P.wood2);
      rect(c, x0, 171, x1 - x0, 2, P.wood1);
      rect(c, x0, 173, x1 - x0, 1, P.wood0);
      rect(c, x0 + 2, 174, 3, 18, P.ink); rect(c, x1 - 5, 174, 3, 18, P.ink);
      rect(c, x0 + 6, 174, x1 - x0 - 12, 10, mix(P.wood0, P.ink, 0.3));
    };
    const monitor = (x, w = 24) => {
      rect(c, x, 144, w, 18, P.ink);
      rect(c, x + 1, 145, w - 2, 16, P.night);
      rect(c, x + 1, 145, w - 2, 1, P.slate);
      rect(c, x + w, 145, 2, 16, mix(P.ink, P.night, 0.5));
      rect(c, x + w / 2 - 1, 162, 3, 4, P.slate); rect(c, x + w / 2 - 1, 162, 1, 4, P.steel);
      rect(c, x + w / 2 - 5, 166, 11, 2, P.slate); rect(c, x + w / 2 - 5, 166, 11, 1, P.fog);
    };
    const keyboard = (x) => { rect(c, x, 166, 10, 2, P.slate); rect(c, x, 166, 10, 1, P.fog); for (let i = 1; i < 10; i += 2) px(c, x + i, 166, P.mist); };
    // desk 1
    desk(220, 302);
    monitor(254);
    keyboard(242);
    rect(c, 283, 166, 3, 2, P.mist); // mouse
    // cactus
    rect(c, 290, 161, 7, 7, P.wood2); rect(c, 290, 161, 7, 1, P.wood3); rect(c, 295, 162, 2, 6, P.wood1);
    rect(c, 292, 151, 3, 10, P.green2); rect(c, 292, 151, 1, 10, P.green3); rect(c, 294, 151, 1, 10, P.green1);
    rect(c, 290, 154, 2, 2, P.green2); rect(c, 290, 152, 1, 2, P.green2);
    rect(c, 295, 156, 2, 2, P.green2); rect(c, 296, 153, 1, 3, P.green2);
    px(c, 293, 150, P.rose); px(c, 292, 150, P.pink);
    px(c, 291, 153, P.lime); px(c, 293, 155, P.lime); px(c, 294, 158, P.lime); px(c, 296, 154, P.lime);
    // desk 2 (faces left)
    desk(342, 410);
    monitor(350);
    keyboard(370);
    // rubber duck
    rect(c, 343, 162, 6, 4, P.yellow); rect(c, 343, 165, 6, 1, P.amber);
    rect(c, 344, 159, 4, 4, P.yellow); px(c, 344, 160, P.ink); rect(c, 342, 161, 2, 1, P.orange);
    px(c, 347, 159, mix(P.yellow, P.white, 0.5));
    // stack of papers
    rect(c, 398, 164, 9, 4, P.white); rect(c, 398, 165, 9, 1, P.mist); rect(c, 398, 167, 9, 1, P.fog);
    // desk 3
    desk(436, 522);
    monitor(470);
    keyboard(458);
    // lava lamp base (blobs dynamic)
    rect(c, 503, 149, 7, 2, P.steel); rect(c, 504, 148, 5, 1, P.fog);
    rect(c, 502, 162, 9, 6, P.steel); rect(c, 502, 162, 9, 1, P.fog); rect(c, 503, 163, 7, 1, P.slate);
    rect(c, 509, 163, 1, 5, P.slate);
    // headphones stand? sticky note on monitor 3
    rect(c, 493, 146, 4, 4, P.yellow);
    // energy drink can
    rect(c, 514, 162, 4, 6, P.lime); rect(c, 514, 162, 4, 1, P.mist); rect(c, 514, 165, 4, 1, P.green2);
    // potted monstera pot
    rect(c, 413, 168, 18, 2, P.wood3);
    rect(c, 414, 170, 16, 22, P.wood2);
    rect(c, 414, 170, 3, 22, mix(P.wood2, P.wood3, 0.4));
    rect(c, 426, 170, 4, 22, P.wood1);
    rect(c, 414, 174, 16, 1, P.wood1);
  });

  // ================================================================ sky / city caches
  const [skyC, skyX] = makeCanvas(SW, SH);
  const skyImg = skyX.createImageData(SW, SH);
  const sky32 = new Uint32Array(skyImg.data.buffer);
  const [cityC, cityX] = makeCanvas(SW, SH);

  const stars = [];
  for (let i = 0; i < 70; i++) stars.push({ x: ri(0, SW - 1), y: ri(2, 60), thr: R() * 0.9, big: R() < 0.12 });

  // buildings
  const far = [];
  for (let x = SX - 6; x < SX + SW + 6;) {
    const w = ri(7, 22);
    far.push({ x, w, top: ri(84, 110), spire: R() < 0.18, step: R() < 0.3, wins: Array.from({ length: 12 }, () => [ri(1, w - 2), ri(2, 20), R()]) });
    x += w + (R() < 0.25 ? 1 : 0);
  }
  const near = [];
  for (let x = SX - 8; x < SX + SW + 8;) {
    let w = ri(14, 30), top = ri(94, 120), kind = 'plain';
    if (x > 455 && x < 480 && !near.some((b) => b.kind === 'tower')) { w = 18; top = 62; kind = 'tower'; }
    else if (x > 290 && x < 320 && !near.some((b) => b.kind === 'tank')) { w = 22; top = 104; kind = 'tank'; }
    else if (x > 230 && x < 260 && !near.some((b) => b.kind === 'board')) { w = 24; top = 112; kind = 'board'; }
    const style = ri(0, 2);
    const wins = [];
    if (style === 0) for (let yy = top + 4; yy < 134; yy += 4) for (let xx = 2; xx < w - 2; xx += 3) wins.push([xx, yy, 2, 2, R()]);
    else if (style === 1) for (let yy = top + 4; yy < 134; yy += 3) { for (let xx = 2; xx < w - 3; xx += ri(4, 7)) wins.push([xx, yy, 3, 1, R()]); }
    else for (let xx = 2; xx < w - 2; xx += 4) for (let yy = top + 3; yy < 134; yy += 6) wins.push([xx, yy, 1, 4, R()]);
    near.push({ x, w, top, kind, wins, ac: R() < 0.5 ? ri(2, w - 6) : -1, ant: R() < 0.25 });
    x += w + ri(0, 3);
  }
  // far-building horizon haze: dither mask built once, tinted per sky step
  const hazeMask = canvas(SW, SH, (c) => {
    for (const bd of far) vdots(c, bd.x - SX, SH - 22, bd.w, 22, '#fff', 0, 0.9);
  });
  const [hazeC, hazeX] = makeCanvas(SW, SH);
  const tower = near.find((b) => b.kind === 'tower');
  const board = near.find((b) => b.kind === 'board');
  const crane = { x: 290, top: 70, jib0: 268, jib1: 322 };
  // flickering TV windows
  const tvs = [];
  for (const b of near) for (const w of b.wins) if (w[4] < 0.05 && tvs.length < 6) tvs.push({ b, w });

  // clouds
  function cloudMask(w, h) {
    const m = new Uint8Array(w * h);
    const bumps = [];
    const n = 2 + fl(w / 11);
    for (let i = 0; i < n; i++) {
      const cx = 4 + (i + 0.5) * (w - 8) / n + (R() - 0.5) * 4;
      const r = h * (0.35 + R() * 0.5) * (1 - Math.abs(i - (n - 1) / 2) / n * 0.8);
      bumps.push([cx, h - 1 - r * 0.7, r]);
    }
    const inside = (x, y) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return false;
      if (y >= h - 3 && x >= 3 && x < w - 3) return true;
      for (const [cx, cy, r] of bumps) { const dx = x - cx, dy = (y - cy) * 1.25; if (dx * dx + dy * dy <= r * r) return true; }
      return false;
    };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!inside(x, y)) continue;
      let v = 2;
      if (!inside(x - 1, y - 2) || !inside(x, y - 1)) v = 3;
      else if (!inside(x + 1, y + 2) || y >= h - 2) v = 1;
      m[y * w + x] = v;
    }
    return { w, h, m };
  }
  const clouds = [];
  for (let i = 0; i < 4; i++) clouds.push({ layer: 0, mask: cloudMask(ri(20, 38), ri(6, 9)), y: ri(44, 72), x0: R() * 600, speed: 1.2 + R() * 0.6 });
  for (let i = 0; i < 3; i++) clouds.push({ layer: 1, mask: cloudMask(ri(36, 60), ri(9, 13)), y: ri(46, 84), x0: R() * 600, speed: 3 + R() * 1.5 });
  for (const cl of clouds) { const [c, x] = makeCanvas(cl.mask.w, cl.mask.h); cl.c = c; cl.x = x; cl.img = x.createImageData(cl.mask.w, cl.mask.h); }

  // sun / moon sprites (cached by colour)
  const [sunC, sunX] = makeCanvas(31, 31);
  function paintSun(col) {
    const c = sunX;
    c.clearRect(0, 0, 31, 31);
    c.globalAlpha = 0.18; disc(c, 15, 15, 14, col);
    c.globalAlpha = 0.25; disc(c, 15, 15, 10, col);
    c.globalAlpha = 1; disc(c, 15, 15, 6, col);
    disc(c, 14, 14, 4, mix(col, P.white, 0.6));
  }
  const moonSpr = canvas(21, 21, (c) => {
    c.globalAlpha = 0.12; disc(c, 10, 10, 9, P.mist);
    c.globalAlpha = 1; disc(c, 10, 10, 5, P.mist);
    disc(c, 9, 9, 4, P.white);
    px(c, 11, 11, P.fog); px(c, 8, 12, P.fog); rect(c, 12, 8, 2, 1, P.fog);
    c.globalCompositeOperation = 'destination-out';
    disc(c, 13, 8, 4, '#000');
  });

  let skyStep = -1, K = keyAt(0);
  function rebuildSky(d) {
    K = keyAt(d);
    const k = K;
    // gradient
    const st = k.sky.map(u32);
    const n = st.length - 1;
    for (let j = 0; j < SH; j++) {
      const f = Math.pow(j / (SH - 1), 1.15) * n;
      const i = Math.min(n - 1, fl(f));
      const tt = f - i;
      const lvl = Math.round(clamp((tt - 0.2) / 0.6, 0, 1) * 16);
      const yy = SY + j;
      const a = st[i], b2 = st[i + 1];
      const row = j * SW;
      for (let x = 0; x < SW; x++) sky32[row + x] = BAYER4[(yy & 3) * 4 + ((SX + x) & 3)] < lvl ? b2 : a;
    }
    // stars
    if (k.stars > 0.02) {
      const sc = u32(P.mist), sw = u32(P.white), sd = u32(mix(P.steel, P.navy, 0.3));
      for (const s of stars) {
        if (k.stars < s.thr) continue;
        const i = s.y * SW + s.x;
        sky32[i] = s.big ? sw : (k.stars - s.thr > 0.25 ? sc : sd);
        if (s.big && k.stars > 0.7) { sky32[i - 1] = sd; sky32[i + 1] = sd; if (s.y > 0) sky32[i - SW] = sd; sky32[i + SW] = sd; }
      }
    }
    skyX.putImageData(skyImg, 0, 0);
    paintSun(k.sun);

    // city
    const c = cityX;
    c.clearRect(0, 0, SW, SH);
    const haze = k.sky[3];
    const farLo = lh(k.far, haze, 0.35);
    for (const bd of far) {
      const x = bd.x - SX, top = bd.top - SY;
      rect(c, x, top, bd.w, SH - top, k.far);
      if (bd.step) rect(c, x + 2, top - 4, bd.w - 4, 4, k.far);
      if (bd.spire) rect(c, x + fl(bd.w / 2), top - 9, 1, 9, k.far);
      for (const [wx, wy, thr] of bd.wins) if (k.lit > thr * 0.9 + 0.05) px(c, x + wx, top + 2 + wy, mix(k.far, P.amber, 0.65));
    }
    hazeX.globalCompositeOperation = 'copy';
    hazeX.drawImage(hazeMask, 0, 0);
    hazeX.globalCompositeOperation = 'source-in';
    hazeX.fillStyle = farLo;
    hazeX.fillRect(0, 0, SW, SH);
    c.drawImage(hazeC, 0, 0);
    // crane
    {
      const cc = lh(k.far, P.ink, 0.2);
      const x = crane.x - SX, top = crane.top - SY;
      for (let y = top; y < SH; y++) { px(c, x, y, cc); px(c, x + 2, y, cc); if ((y & 1) === 0) px(c, x + 1, y, cc); }
      rect(c, crane.jib0 - SX, top, crane.jib1 - crane.jib0, 1, cc);
      for (let xx = crane.jib0 - SX; xx < crane.jib1 - SX; xx += 2) px(c, xx, top + 1, cc);
      rect(c, crane.jib0 - SX, top + 1, 5, 3, cc);
      rect(c, x - 1, top - 4, 5, 4, cc);
      line(c, x + 1, top - 4, crane.jib1 - SX - 1, top, cc);
      line(c, x + 1, top - 4, crane.jib0 - SX, top, cc);
      rect(c, 312 - SX, top + 1, 1, 18, cc);
      rect(c, 310 - SX, top + 19, 5, 3, cc);
    }
    // near buildings
    const sunLeft = sunPos(k.d).x < SX + SW / 2;
    for (const bd of near) {
      const x = bd.x - SX, top = bd.top - SY;
      rect(c, x, top, bd.w, SH - top, k.near);
      rect(c, sunLeft ? x : x + bd.w - 1, top, 1, SH - top, k.edge);
      rect(c, x, top, bd.w, 1, k.edge);
      rect(c, sunLeft ? x + bd.w - 2 : x + 1, top + 1, 1, SH - top, lh(k.near, P.ink, 0.25));
      for (const [wx, wy, ww, wh, thr] of bd.wins) {
        const lit = k.lit > thr * 0.92 + 0.04;
        rect(c, x + wx, wy - SY, ww, wh, lit ? (thr < 0.3 ? P.yellow : thr < 0.7 ? P.amber : mix(P.amber, P.white, 0.4)) : k.win);
      }
      if (bd.ac >= 0) { rect(c, x + bd.ac, top - 3, 4, 3, k.near); rect(c, x + bd.ac, top - 3, 4, 1, k.edge); }
      if (bd.ant) rect(c, x + 3, top - 6, 1, 6, k.near);
      if (bd.kind === 'tower') {
        rect(c, x + 3, top - 6, bd.w - 6, 6, k.near); rect(c, x + 3, top - 6, bd.w - 6, 1, k.edge);
        rect(c, x + 6, top - 12, bd.w - 12, 6, k.near);
        rect(c, x + fl(bd.w / 2), top - 24, 1, 12, k.near);
      }
      if (bd.kind === 'tank') {
        const tx = x + 5;
        rect(c, tx, top - 10, 9, 7, lh(k.near, P.wood1, 0.35));
        rect(c, tx, top - 10, 9, 1, k.edge);
        rect(c, tx - 1, top - 11, 11, 1, k.near); rect(c, tx + 2, top - 13, 5, 2, k.near);
        rect(c, tx + 1, top - 3, 1, 3, k.near); rect(c, tx + 7, top - 3, 1, 3, k.near);
      }
      if (bd.kind === 'board') {
        rect(c, x + 3, top - 12, 18, 9, P.ink);
        rect(c, x + 6, top - 3, 1, 3, k.near); rect(c, x + 17, top - 3, 1, 3, k.near);
      }
    }
    // clouds recolour
    const cc = [0, u32(k.cloud[2]), u32(k.cloud[1]), u32(k.cloud[0])];
    const ccFar = [0, u32(lh(k.cloud[2], k.sky[1], 0.35)), u32(lh(k.cloud[1], k.sky[1], 0.35)), u32(lh(k.cloud[0], k.sky[1], 0.3))];
    for (const cl of clouds) {
      const d32 = new Uint32Array(cl.img.data.buffer);
      const pal = cl.layer ? cc : ccFar;
      for (let i = 0; i < cl.mask.m.length; i++) d32[i] = pal[cl.mask.m[i]];
      cl.x.putImageData(cl.img, 0, 0);
    }
  }

  // ================================================================ lighting sprites (foreground)
  const CONE_H = 200;
  const cone = canvas(161, CONE_H, (c) => {
    for (let j = 0; j < CONE_H; j++) {
      const hw = Math.round(6 + j * 0.36);
      const band = fl(j / 14);
      const fade = Math.max(0, 1 - band / (CONE_H / 14));
      c.fillStyle = scaleHex('#ffc878', 0.10 * fade);
      c.fillRect(80 - hw, j, hw * 2 + 1, 1);
      const hi = Math.round(hw * 0.55);
      c.fillStyle = scaleHex('#ffc878', 0.18 * fade);
      c.fillRect(80 - hi, j, hi * 2 + 1, 1);
    }
  });
  const bulbGlow = canvas(41, 41, (c) => {
    c.fillStyle = scaleHex('#ffc070', 0.07); fillDisc(c, 20, 20, 13);
    c.fillStyle = scaleHex('#ffc070', 0.12); fillDisc(c, 20, 20, 8);
    c.fillStyle = scaleHex('#ffd8a0', 0.25); fillDisc(c, 20, 20, 4);
  });
  function fillDisc(c, cx, cy, r) {
    for (let y = -r; y <= r; y++) { const s = fl(Math.sqrt(r * r + r * 0.8 - y * y)); c.fillRect(cx - s, cy + y, s * 2 + 1, 1); }
  }
  // window light shafts, slanting right (index 1) or left (index 0)
  const shafts = [-1, 1].map((dir) => canvas(W, H, (c) => {
    for (const wn of WINS) for (const [pa, pb] of wn.panes) {
      for (let y = GT; y < 300; y++) {
        const k = y < GB ? 1 : Math.max(0, 1 - (y - GB) / 170);
        const q = Math.round(k * 5) / 5;
        if (q <= 0) continue;
        const off = Math.round((y - GT) * 0.3 * dir);
        c.fillStyle = scaleHex('#fff0d0', 0.16 * q);
        c.fillRect(pa + 4 + off, y, pb - pa - 8, 1);
      }
    }
  }));
  const vignette = canvas(W, H, (c) => {
    const img = c.createImageData(W, H);
    const d = img.data;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const nx = (x - W / 2) / (W / 2), ny = (y - 160) / 170;
      const r = Math.sqrt(nx * nx * 0.9 + ny * ny);
      let a = clamp((r - 0.7) / 0.6, 0, 1);
      a = Math.round(a * a * 6) / 6;
      const i = (y * W + x) * 4;
      d[i] = 20; d[i + 1] = 18; d[i + 2] = 31;
      d[i + 3] = Math.round(a * 0.55 * 255);
    }
    c.putImageData(img, 0, 0);
  });
  const beamSprites = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    const len = Math.round(Math.cos(a) * 120);
    const spread = 0.04 + Math.abs(Math.sin(a)) * 0.1;
    beamSprites.push(canvas(320, 120, (c) => {
      const steps = Math.abs(len);
      for (let s = 2; s < steps; s++) {
        const x = 160 + Math.sign(len) * s;
        const hh = Math.round(2 + s * spread);
        const k = 1 - s / steps;
        c.fillStyle = scaleHex('#ff3040', 0.2 * (Math.round(k * 4) / 4));
        c.fillRect(x, 60 - hh, 1, hh * 2 + 1);
      }
    }));
  }
  const monGlow = canvas(40, 30, (c) => {
    c.fillStyle = '#060a10'; c.fillRect(0, 4, 40, 22); c.fillRect(4, 1, 32, 28);
    c.fillStyle = '#0a1018'; c.fillRect(5, 4, 30, 22);
    c.fillStyle = '#0e1622'; c.fillRect(8, 6, 24, 18);
  });

  // ================================================================ screen content strips
  const codeStrip = canvas(22, 256, (c) => {
    rect(c, 0, 0, 22, 256, mix(P.navy, P.ink, 0.3));
    const cols = [P.cyan, P.amber, P.rose, P.lime, P.mist, P.violet3];
    let ind = 1;
    for (let y = 1; y < 256; y += 2) {
      if (R() < 0.12) { ind = 1; continue; }
      ind = clamp(ind + (R() < 0.3 ? 2 : R() < 0.3 ? -2 : 0), 1, 9);
      let x = ind;
      const segs = ri(1, 3);
      for (let s = 0; s < segs && x < 20; s++) {
        const l = Math.min(ri(2, 6), 21 - x);
        rect(c, x, y, l, 1, pick(cols));
        x += l + 1;
      }
    }
  });
  const termStrip = canvas(22, 256, (c) => {
    for (let y = 0; y < 256; y += 2) {
      const l = ri(4, 20);
      rect(c, 1, y, 2, 1, P.green3);
      rect(c, 4, y, l - 3, 1, R() < 0.2 ? P.lime : P.green2);
    }
  });

  // ================================================================ runtime state
  const st = {
    lastT: null, typeA: 0, typeB: 0, typeC: 0, paperClock: 0, papers: [],
    vac: { x: 300, dir: 1, pause: 0, bump: 0 },
  };
  const rr = rng(seed * 7 + 3);

  function lampOn(i, t) {
    if (i !== FLICKER_LAMP) return 1;
    const cyc = fl(t / 11);
    const ph = t - cyc * 11;
    const st0 = 3 + hash(cyc + S) * 6;
    if (ph < st0 || ph > st0 + 0.9) return 1;
    const f = fl(t * 15);
    return hash(f * 3 + S) < 0.5 ? 0 : hash(f + 99) < 0.5 ? 0.5 : 1;
  }

  // ================================================================ per-frame draw helpers
  function drawSkyLayer(ctx, t, k, d) {
    ctx.drawImage(skyC, SX, SY);
    // twinkle
    if (k.stars > 0.3) {
      const f = fl(t * 4);
      for (let i = 0; i < 4; i++) {
        const s = stars[fl(hash(f * 5 + i) * stars.length)];
        if (!s.big && k.stars > s.thr) px(ctx, SX + s.x, SY + s.y, P.white);
      }
    }
    // sun & moon
    const sp = sunPos(d);
    if (sp.vis) ctx.drawImage(sunC, sp.x - 15, sp.y - 15);
    const mp = moonPos(d);
    if (mp.vis) ctx.drawImage(moonSpr, mp.x - 10, mp.y - 10);
    // far plane: blinking dot plane every ~45s
    {
      const cyc = fl(t / 45), ph = t - cyc * 45;
      if (ph < 40) {
        const dir = hash(cyc + 5) < 0.5 ? 1 : -1;
        const x = Math.round(dir > 0 ? SX - 10 + ph * 9 : SX + SW + 10 - ph * 9);
        const y = 48 + fl(hash(cyc + 9) * 16);
        if (k.light > 0.35) {
          const c = mix(P.mist, k.sky[0], 0.2);
          rect(ctx, x - 3, y, 7, 1, c); px(ctx, x + dir * 4, y, c); rect(ctx, x, y - 1, 2, 1, c); px(ctx, x - dir * 3, y - 1, c); px(ctx, x - 1, y + 1, c);
          // contrail
          for (let i = 6; i < 40; i += 1) if (((i * 3) & 7) < 5) px(ctx, x - dir * i, y, mix(k.sky[1], P.white, Math.max(0, 0.5 - i / 80)));
        } else {
          const f = fl(t * 3) % 3;
          px(ctx, x, y, f === 0 ? P.red2 : P.night);
          px(ctx, x + 2, y, f === 1 ? P.white : P.night);
        }
      }
    }
    // clouds
    for (const cl of clouds) {
      const span = SW + cl.mask.w + 30;
      const x = SX - cl.mask.w + (((cl.x0 + fl(t * cl.speed)) % span + span) % span);
      if (cl.layer === 0) ctx.drawImage(cl.c, x, cl.y);
    }
    ctx.drawImage(cityC, SX, SY);
    for (const cl of clouds) {
      if (cl.layer !== 1) continue;
      const span = SW + cl.mask.w + 30;
      const x = SX - cl.mask.w + (((cl.x0 + fl(t * cl.speed)) % span + span) % span);
      ctx.drawImage(cl.c, x, cl.y);
    }
    // antenna + crane lights
    if ((fl(t * 1.5) & 1) === 0 || k.light > 0.8) {
      const on = (fl(t * 1.5) & 1) === 0;
      if (on) {
        px(ctx, tower.x + fl(tower.w / 2), tower.top - 25, P.red2);
        if (k.light < 0.5) { px(ctx, tower.x + fl(tower.w / 2) - 1, tower.top - 25, P.red1); px(ctx, tower.x + fl(tower.w / 2) + 1, tower.top - 25, P.red1); }
      }
    }
    if ((fl(t * 1.1 + 0.5) & 1) === 0) px(ctx, crane.jib1 - 1, crane.top - 1, P.red2);
    // billboard
    if (board) {
      const x = board.x + 4, y = board.top - 11;
      const night = k.lit > 0.3;
      const f = fl(t * 2);
      const flick = night && hash(fl(t * 8)) < 0.04;
      rect(ctx, x, y, 16, 7, night ? P.night : mix(P.ink, P.night, 0.5));
      if (!flick) {
        const c1 = night ? P.cyan : mix(P.cyan, P.slate, 0.4), c2 = night ? P.pink : mix(P.pink, P.slate, 0.4);
        text(ctx, 'AI', x + 2, y + 1, f % 4 === 3 ? c2 : c1);
        // little heart
        rect(ctx, x + 10, y + 2, 2, 1, c2); rect(ctx, x + 13, y + 2, 2, 1, c2); rect(ctx, x + 10, y + 3, 5, 1, c2); rect(ctx, x + 11, y + 4, 3, 1, c2); px(ctx, x + 12, y + 5, c2);
      }
    }
    // TV flicker windows
    if (k.lit > 0.5) {
      tvs.forEach(({ b, w }, i) => {
        const v = hash(fl(t * 6) * 13 + i);
        rect(ctx, b.x + w[0], w[1], w[2], w[3], v < 0.33 ? P.cyan : v < 0.66 ? P.blue1 : mix(P.cyan, P.white, 0.4));
      });
    }
    // birds
    if (k.light > 0.4) {
      const cyc = fl(t / 30), ph = t - cyc * 30;
      if (ph < 18) {
        const dir = hash(cyc + 77) < 0.5 ? 1 : -1;
        const bx = dir > 0 ? SX - 20 + ph * 22 : SX + SW + 20 - ph * 22;
        const by = 66 + hash(cyc + 3) * 30;
        for (let i = 0; i < 4; i++) {
          const x = Math.round(bx - dir * (i * 7 + (i % 2) * 2)), y = Math.round(by + (i % 2) * 4 + i + Math.sin(t * 2 + i) * 2);
          const f = (fl(t * 8) + i * 2) % 4 < 2;
          const c = mix(P.ink, k.sky[1], 0.25);
          if (f) { px(ctx, x - 1, y - 1, c); px(ctx, x, y, c); px(ctx, x + 1, y - 1, c); px(ctx, x - 2, y - 1, c); px(ctx, x + 2, y - 1, c); }
          else { px(ctx, x - 1, y, c); px(ctx, x, y, c); px(ctx, x + 1, y, c); px(ctx, x - 2, y + 1, c); px(ctx, x + 2, y + 1, c); }
        }
      }
    }
  }

  function drawMeeting(ctx, t, env) {
    const on = env.meeting;
    ctx.drawImage(on ? meetOn : meetOff, 0, 0);
    // screen
    const sx = 9, sy = 95, sw = 48, sh = 29;
    if (on) {
      rect(ctx, sx, sy, sw, sh, P.white);
      rect(ctx, sx, sy, sw, 6, P.blue0);
      const slide = fl(t / 6) % 3;
      const titles = ['SYNERGY', 'GROWTH', 'KPI'];
      text(ctx, titles[slide], sx + 2, sy + 1 - 0, P.white);
      const ph = t % 6;
      const f = fl(ph * 8);
      const bx = sx + 4, by = sy + sh - 3;
      rect(ctx, bx - 1, sy + 8, 1, sh - 10, P.fog); rect(ctx, bx - 1, by, sw - 6, 1, P.fog);
      if (slide === 0) {
        const cols = [P.cyan, P.amber, P.rose, P.green3, P.violet2, P.blue1];
        for (let i = 0; i < 6; i++) {
          const target = 4 + fl(hash(i + fl(t / 6) * 7) * 14);
          const hgt = Math.min(target, Math.max(0, f - i * 2));
          rect(ctx, bx + 2 + i * 7, by - hgt, 5, hgt, cols[i]);
          rect(ctx, bx + 2 + i * 7, by - hgt, 5, Math.min(1, hgt), mix(cols[i], P.white, 0.5));
        }
      } else if (slide === 1) {
        let lx = bx, ly = by - 4;
        const n = Math.min(14, f);
        for (let i = 0; i < n; i++) {
          const nx = bx + (i + 1) * 3, ny = by - 3 - fl(i * 0.9) - fl(hash(i * 3 + 1) * 6);
          line(ctx, lx, ly, nx, ny, P.green2);
          lx = nx; ly = ny;
        }
        if (f > 16 && fl(t * 4) % 2) {
          rect(ctx, sx + 38, sy + 10, 3, 9, P.red2); rect(ctx, sx + 36, sy + 12, 7, 1, P.red2); rect(ctx, sx + 37, sy + 11, 5, 1, P.red2);
        }
      } else {
        const pk = cached('pie' + (f % 16), 21, 21, (c) => {
          const cols = [P.cyan, P.amber, P.rose, P.violet2];
          for (let y = -9; y <= 9; y++) for (let x = -9; x <= 9; x++) {
            if (x * x + y * y > 85) continue;
            const a = (Math.atan2(y, x) / TAU + 1 + (f % 16) / 64) % 1;
            px(c, 10 + x, 10 + y, cols[a < 0.45 ? 0 : a < 0.7 ? 1 : a < 0.9 ? 2 : 3]);
          }
        });
        ctx.drawImage(pk, sx + 6, sy + 7);
        for (let i = 0; i < 3; i++) { rect(ctx, sx + 30, sy + 10 + i * 5, 3, 3, [P.cyan, P.amber, P.rose][i]); rect(ctx, sx + 35, sy + 11 + i * 5, 8, 1, P.fog); }
      }
      // laser dot
      const lf = fl(t * 6);
      const lx = sx + 10 + fl(hash(lf) * 30), ly = sy + 10 + fl(hash(lf + 5) * 14);
      px(ctx, lx, ly, P.red2); px(ctx, lx + 1, ly, P.rose);
    } else {
      // standby dot
      if (fl(t * 0.7) % 2) px(ctx, sx + sw - 3, sy + sh - 2, P.blue1);
    }
    if (on) {
      const f = fl(t * 3);
      // presenter
      const pcyc = fl(t / 2.2);
      const pa = ['point', 'point', 'up', 'down', 'point'][fl(hash(pcyc + 11) * 5)];
      const bob = fl(t * 2) % 2;
      ctx.drawImage(cached('pres' + pa, 16, 38, (c) => drawPresenter(c, { arm: pa })), 58, 130 + bob);
      // seated
      const armA = hash(fl(t / 1.5) + 21) < 0.3 ? 'right' : 'down';
      const armB = hash(fl(t / 1.8) + 41) < 0.35 ? 'left' : 'down';
      ctx.drawImage(cached('mA' + armA, 18, 26, (c) => drawMeetPerson(c, MP.A, { arm: armA })), 77, 122 + (armA === 'right' && f % 2 ? 1 : 0));
      ctx.drawImage(cached('mB' + armB, 18, 26, (c) => drawMeetPerson(c, MP.B, { arm: armB })), 99, 122 + ((f + 1) % 4 === 0 ? 1 : 0));
      // Kostyan: bored, propped on his fist, nods with env.nod
      const nod = clamp(env.nod || 0, 0, 1);
      const dy = Math.round(nod * 3);
      const blink = (t % 4.3) < 0.18 || nod > 0.5;
      const sigh = (t % 9) > 8.2 ? -1 : 0;
      const kp = { ...MP.K, headRows: blink ? MEET_HEADS.kostSleep : MEET_HEADS.kost };
      ctx.drawImage(cached('mK' + dy + blink, 18, 30, (c) => drawMeetPerson(c, kp, { arm: 'prop', headDy: dy })), 123, 122 + sigh);
    }
    ctx.drawImage(on ? meetTable : meetTableDim, 0, 0);
  }

  function drawCoworkers(ctx, t, env, dt) {
    const stress = clamp(env.stress || 0, 0, 1);
    const danger = clamp(env.danger || 0, 0, 1);
    st.typeA += dt * (7 + stress * 10);
    st.typeB += dt * (6 + stress * 10);
    st.typeC += dt * (8 + stress * 10);
    // --- C1 beard: types, sips coffee
    {
      const cw = CO[0];
      const cyc = t % 14;
      const sip = cyc > 10 && cyc < 12.5;
      const burst = Math.sin(t * 0.9) > -0.6;
      const pose = sip ? { arm: 'sip', bob: 0 } : { arm: 'type', type: burst ? fl(st.typeA) % 3 : 0, bob: fl(t * 1.3) % 5 === 0 ? 1 : 0 };
      ctx.drawImage(coSprite(cw, pose), cw.x, 134);
      if (!sip) { rect(ctx, 278, 162, 4, 5, P.mist); rect(ctx, 278, 162, 4, 1, P.white); rect(ctx, 278, 164, 4, 1, P.red1); px(ctx, 282, 163, P.fog); }
    }
    // --- C2 bun: types, sometimes thinks (hand on chin)
    {
      const cw = CO[1];
      const think = (t % 11) > 7.5 && stress < 0.6;
      const pose = think ? { arm: 'chin', bob: 0 } : { arm: 'type', type: fl(st.typeB) % 3, bob: 0 };
      ctx.drawImage(coSprite(cw, pose), cw.x, 134);
    }
    // --- C3 afro: head-bobs to music
    {
      const cw = CO[2];
      const bob = fl(t * 2.4) % 2;
      const pose = { arm: 'type', type: Math.sin(t * 0.7) > -0.3 ? fl(st.typeC) % 3 : 1, bob };
      ctx.drawImage(coSprite(cw, pose), cw.x, 134);
    }
    ctx.drawImage(front, 0, 0);
    // monitors content
    // C1 code
    {
      const off = fl(st.typeA * 0.5) % 200;
      ctx.drawImage(codeStrip, 0, off, 22, 15, 255, 145, 22, 15);
      if (fl(t * 2) % 2) rect(ctx, 255 + 2 + fl(hash(fl(st.typeA)) * 14), 158, 2, 1, P.white);
    }
    // C2 chart
    {
      const x = 351, y = 145;
      rect(ctx, x, y, 22, 15, mix(P.night, P.ink, 0.3));
      rect(ctx, x + 1, y + 1, 20, 2, P.violet1);
      const f = fl(t * 1.5);
      for (let i = 0; i < 5; i++) {
        const hh = 2 + fl(hash(f * 7 + i) * 8);
        rect(ctx, x + 2 + i * 4, y + 13 - hh, 3, hh, i % 2 ? P.amber : P.cyan);
      }
      let ly = y + 7;
      for (let i = 0; i < 20; i += 2) { const ny = y + 5 + fl(hash(f + i * 3) * 5); line(ctx, x + 1 + i, ly, x + 3 + i, ny, P.rose); ly = ny; }
    }
    // C3 terminal
    {
      const x = 471, y = 145;
      rect(ctx, x, y, 22, 15, P.ink);
      const off = fl(st.typeC * 0.8) % 220;
      if (danger > 0.3) {
        ctx.drawImage(termStrip, 0, off, 22, 15, x, y, 22, 15);
        for (let i = 0; i < 3; i++) rect(ctx, x + 1, y + 2 + i * 5, 6 + fl(hash(fl(t * 3) + i) * 14), 1, P.red2);
        if (fl(t * 4) % 2) rect(ctx, x, y, 22, 1, P.red2);
      } else {
        ctx.drawImage(termStrip, 0, off, 22, 15, x, y, 22, 15);
      }
      if (fl(t * 2) % 2) rect(ctx, x + 2, y + 13, 2, 2, P.lime);
    }
    // glow on monitors edges
  }

  function drawLiving(ctx, t, env, k) {
    const danger = clamp(env.danger || 0, 0, 1);
    // ---- lamps (shades + bulbs)
    LAMPS.forEach((L, i) => {
      const on = lampOn(i, t);
      const x = L.x, y = L.y;
      rect(ctx, x, 20, 1, y - 20, P.ink);
      rect(ctx, x - 1, y - 2, 3, 2, P.ink);
      // shade
      const rowsW = [4, 6, 8, 10, 12, 14];
      rowsW.forEach((w, j) => {
        rect(ctx, x - w / 2, y + j, w, 1, P.green1);
        px(ctx, x - w / 2, y + j, P.ink); px(ctx, x + w / 2 - 1, y + j, P.ink);
        px(ctx, x - w / 2 + 1, y + j, P.green2);
      });
      rect(ctx, x - 1, y, 2, 1, P.green2);
      rect(ctx, x - 7, y + 5, 14, 1, P.green0);
      const bc = on >= 1 ? mix(P.yellow, P.white, 0.6) : on > 0 ? P.amber : P.slate;
      rect(ctx, x - 2, y + 6, 4, 1, bc);
      if (on >= 1) { px(ctx, x - 6, y + 5, P.amber); px(ctx, x + 5, y + 5, P.amber); rect(ctx, x - 4, y + 5, 8, 1, P.amber); }
    });

    // ---- meeting sign
    {
      const on = env.meeting;
      const c = on ? P.amber : mix(P.fog, P.navy, 0.35);
      text(ctx, 'MEETING', 69 - fl(textW('MEETING') / 2), 29, c);
      if (on) { px(ctx, 41, 30, P.orange); px(ctx, 96, 30, P.orange); }
      const lampC = on ? ((fl(t * 1.5) % 2) ? P.red2 : P.red1) : P.green3;
      rect(ctx, 106, 29, 4, 4, lampC);
      px(ctx, 106, 29, on ? P.rose : P.lime);
    }

    // ---- clock hands
    {
      const clock = env.clock == null ? (t / 120) % 1 : env.clock;
      const { x, y } = CLOCK;
      const ah = ((9 + clock) / 12) * TAU, am = clock * TAU, as = (fl(t) % 60) / 60 * TAU;
      const hx = x + Math.round(Math.sin(ah) * 6), hy = y - Math.round(Math.cos(ah) * 6);
      line(ctx, x, y, hx, hy, P.ink); line(ctx, x + 1, y, hx + 1, hy, P.ink);
      line(ctx, x, y, x + Math.round(Math.sin(am) * 10), y - Math.round(Math.cos(am) * 10), P.ink);
      line(ctx, x, y, x + Math.round(Math.sin(as) * 10), y - Math.round(Math.cos(as) * 10), P.red2);
      rect(ctx, x, y, 2, 2, P.ink); px(ctx, x, y, P.red2);
    }

    // ---- days since incident digit
    {
      const blink = danger > 0.3 && fl(t * 3) % 2;
      if (!blink) {
        rows(ctx, 614, 94, ['11111', '10001', '10001', '10001', '10001', '10001', '11111'].map((r) => r.replace(/1/g, 'r').replace(/0/g, '.')), { r: P.red2 });
        rows(ctx, 615, 95, ['.....', '.....'], {});
      }
    }

    // ---- beacon dome
    {
      const { x, y } = BEACON;
      const active = danger > 0.02;
      const f = fl(t * 12) % 8;
      for (let j = 0; j < 7; j++) {
        const w = [4, 6, 8, 8, 10, 10, 10][j];
        rect(ctx, x - w / 2, y - 1 + j, w, 1, active ? P.red1 : P.red0);
        px(ctx, x - w / 2, y - 1 + j, P.ink); px(ctx, x + w / 2 - 1, y - 1 + j, P.ink);
      }
      rect(ctx, x - 2, y - 2, 4, 1, P.ink);
      if (active) {
        // rotating reflector
        const cx = x - 4 + Math.round(((Math.sin((f / 8) * TAU) + 1) / 2) * 7);
        rect(ctx, cx, y + 1, 2, 5, P.red2);
        if (f < 4) rect(ctx, cx, y + 2, 1, 3, P.rose);
        px(ctx, x - 2, y + 1, P.rose);
      } else {
        px(ctx, x - 2, y + 1, P.red1); px(ctx, x - 3, y + 2, P.red1);
      }
    }

    // ---- kanban: one sticky flutters, stickies drawn here
    {
      const bx = 346, by = 52;
      const notes = [
        [3, 13, P.yellow], [11, 13, P.rose], [3, 21, P.cyan], [11, 22, P.yellow], [4, 30, P.lime], [12, 31, P.rose], [3, 39, P.yellow],
        [23, 13, P.amber], [30, 15, P.cyan], [24, 23, P.rose],
        [43, 14, P.lime], [50, 13, P.lime], [44, 24, P.yellow],
      ];
      const flutterIdx = 5;
      notes.forEach(([nx, ny, c], i) => {
        const x = bx + nx, y = by + ny;
        rect(ctx, x, y, 7, 7, c);
        rect(ctx, x, y, 7, 1, mix(c, P.white, 0.35));
        rect(ctx, x, y + 6, 7, 1, mix(c, P.ink, 0.25));
        rect(ctx, x + 1, y + 2, 4, 1, mix(c, P.ink, 0.45));
        rect(ctx, x + 1, y + 4, 3 + (i % 2), 1, mix(c, P.ink, 0.45));
        if (i === flutterIdx) {
          const fl2 = (t % 5) < 1.2 ? fl(t * 10) % 3 : 0;
          if (fl2) { px(ctx, x + 6, y + 6, P.white); px(ctx, x + 5, y + 6, mix(c, P.ink, 0.25)); rect(ctx, x + 5, y + 5, 2, 1, mix(c, P.white, 0.5)); if (fl2 === 2) px(ctx, x + 6, y + 5, P.white); }
        }
      });
      // hanging pothos on top of the board
      const px0 = 398, py0 = 45;
      rect(ctx, px0, py0, 8, 7, P.wood2); rect(ctx, px0, py0, 8, 1, P.wood3); rect(ctx, px0 + 6, py0 + 1, 2, 6, P.wood1);
      const sway = Math.round(Math.sin(t * 0.9) * 1.2);
      for (let v = 0; v < 2; v++) {
        const vx = px0 + 9 + v * 2;
        for (let y = py0 + 4; y < py0 + 30 + v * 10; y++) {
          const dx = Math.round(((y - py0) / 40) * sway);
          px(ctx, vx + dx, y, P.green1);
          if ((y + v) % 4 === 0) { rect(ctx, vx + dx + ((y >> 2) % 2 ? 1 : -2), y, 2, 2, P.green2); px(ctx, vx + dx + ((y >> 2) % 2 ? 1 : -2), y, P.green3); }
        }
      }
      for (const [dx, dy] of [[-1, -2], [2, -3], [4, -1], [-2, 0]]) { rect(ctx, px0 + 3 + dx, py0 + dy, 2, 2, P.green2); px(ctx, px0 + 3 + dx, py0 + dy, P.green3); }
    }

    // ---- poster corner curl
    if ((t % 8) < 1) {
      const f = fl(t * 8) % 3;
      if (f) { rect(ctx, 201, 93, 3, 3, P.wood0); px(ctx, 201, 93, mix(P.mist, P.yellow, 0.2)); px(ctx, 202, 94, P.white); }
    }

    // ---- water cooler bubble
    {
      const cyc = fl(t / 5), ph = t - cyc * 5;
      if (ph < 1.4) {
        const y = 122 - fl(ph * 10) * 1.2;
        const x = 162 + (fl(ph * 10) % 2) + fl(hash(cyc) * 3) - 1;
        if (y > 110) { rect(ctx, x, y, 2, 2, P.mist); px(ctx, x, y, P.white); }
        if (ph < 0.8) { px(ctx, x + 3, y + 3, P.mist); }
      }
    }

    // ---- coffee machine: LED, drip, steam
    {
      const x = 180, y = 116;
      const brew = (t % 18) < 4;
      px(ctx, x + 6, y + 6, brew ? P.amber : P.green3);
      if (brew) {
        px(ctx, x + 8, y + 6, fl(t * 4) % 2 ? P.amber : P.green0);
        const f = fl(t * 12);
        for (let i = 0; i < 2; i++) { const dy = (f + i * 3) % 5; px(ctx, x + 12, y + 17 + dy, P.wood1); }
        rect(ctx, x + 10, y + 22, 4, 1, P.wood1);
      }
      // steam from mug on counter
      for (let i = 0; i < 6; i++) {
        const life = ((t * 0.9 + i / 6) % 1);
        const yy = 141 - fl(life * 18);
        const xx = 208 + Math.round(Math.sin(life * 7 + i * 2) * 1.5);
        if (life < 0.85) px(ctx, xx, yy, life < 0.5 ? P.mist : P.fog);
      }
    }

    // ---- lava lamp blobs
    {
      rect(ctx, 504, 151, 5, 11, mix(P.plum, P.violet0, 0.3));
      rect(ctx, 504, 151, 1, 11, P.plum);
      for (let i = 0; i < 3; i++) {
        const ph = (t * 0.12 + i * 0.37) % 1;
        const yy = 160 - Math.round((0.5 - Math.cos(ph * TAU) / 2) * 8);
        rect(ctx, 505 + (i % 2), yy, 2 + (i === 0 ? 1 : 0), 2, i === 1 ? P.rose : P.orange);
      }
      rect(ctx, 504, 160, 5, 2, P.orange);
    }

    // ---- duck wobble
    if ((t % 6) < 0.5 && fl(t * 8) % 2) { px(ctx, 343, 158, P.yellow); }

    // ---- monstera leaves
    {
      const baseX = 422, baseY = 168;
      const leaves = [[-9, -40, -1], [6, -44, 1], [-12, -24, -1], [10, -28, 1], [-3, -50, -1], [2, -20, 1], [13, -40, 1]];
      leaves.forEach(([lx, ly, dir], i) => {
        const sw = Math.round(Math.sin(t * 1.1 + i * 1.7) * 1.1);
        const tx = baseX + lx + sw, ty = baseY + ly;
        line(ctx, baseX + (i % 3) - 1, baseY, tx, ty + 3, P.green1);
        const L = cached('leaf' + dir, 13, 9, (c) => {
          rows(c, 0, 0, [
            '..aaaa.......',
            '.aCCCBaa.....',
            'aCBbBBBBaa...',
            'aBBBbBB.BBaa.',
            'ahhhhhhhhhhha',
            'aBBBbBB.BBaa.',
            'aB.BBbBBaa...',
            '.aaBBaaa.....',
            '...aa........',
          ].map((r) => (dir > 0 ? r : r.split('').reverse().join(''))), { a: P.green0, B: P.green2, b: P.green1, h: P.green3, C: P.green3 });
        });
        ctx.drawImage(L, dir > 0 ? tx : tx - 12, ty - 1);
      });
    }

    // ---- cat on the W2 sill
    {
      const x = 520, y = 123;
      const breath = (t % 2.6) < 1.3 ? 0 : 1;
      const tailF = (t % 7) < 1.2 ? 1 + (fl(t * 6) % 2) : 0;
      const ear = (t % 13) < 0.25 ? 1 : 0;
      const key = 'cat' + breath + tailF + ear;
      const cat = cached(key, 25, 13, (c) => {
        const g = P.fog, gd = P.steel, gl = P.mist, o = P.ink;
        const inBody = (x, y) => y <= 12 && ((x - 14) / 8.6) ** 2 + ((y - 8) / (4.6 + breath)) ** 2 <= 1;
        const inHead = (x, y) => ((x - 5.5) / 4.3) ** 2 + ((y - 8.3) / 3.4) ** 2 <= 1;
        const earL = (x, y) => (y === 4 - ear && x === 2) || (y === 5 && x >= 2 && x <= 3);
        const earR = (x, y) => (y === 4 && x === 8) || (y === 5 && x >= 7 && x <= 8);
        const tipY = [10, 8, 9][tailF], tipX = [21, 22, 23][tailF];
        const inTail = (x, y) => (y === 12 && x >= 5 && x <= 20) || (x >= 20 && x <= tipX && y >= tipY && y <= 12 && x - 20 <= 12 - y + 1);
        const inside = (x, y) => inBody(x, y) || inHead(x, y) || earL(x, y) || earR(x, y) || inTail(x, y);
        for (let y = 0; y < 13; y++) for (let x = 0; x < 25; x++) {
          if (inside(x, y)) {
            let col = g;
            if (inTail(x, y) && !inHead(x, y)) col = (x + y) % 3 === 0 ? gd : g;
            else if (inBody(x, y) && !inHead(x, y)) {
              if (!inBody(x, y - 1) || !inBody(x, y - 2)) col = gl;
              if ((x === 12 || x === 15 || x === 18) && y < 9) col = gd;
              if (y >= 11) col = gd;
            } else if (inHead(x, y)) {
              if (!inHead(x, y - 1)) col = gl;
            }
            if (earL(x, y) || earR(x, y)) col = (x === 3 || x === 7) && y === 5 ? P.rose : g;
            px(c, x, y, col);
          } else if (inside(x - 1, y) || inside(x + 1, y) || inside(x, y - 1) || inside(x, y + 1)) {
            px(c, x, y, o);
          }
        }
        // face: closed eyes, nose, white muzzle
        rect(c, 3, 8, 2, 1, o); rect(c, 7, 8, 2, 1, o);
        rect(c, 4, 10, 4, 1, P.white); px(c, 5, 9, P.rose); px(c, 6, 9, P.rose);
      });
      ctx.drawImage(cat, x, y);
      // sleeping z's: tiny drifting pixels
      const zc = (t % 4) / 4;
      if (zc < 0.7) {
        const zx = x + 3 + fl(zc * 6), zy = y - 3 - fl(zc * 10);
        rect(ctx, zx, zy, 4, 1, P.mist); px(ctx, zx + 2, zy + 1, P.mist); px(ctx, zx + 1, zy + 2, P.mist); rect(ctx, zx, zy + 3, 4, 1, P.mist);
      }
    }

    // ---- paper from the printer
    {
      const stress = clamp(env.stress || 0, 0, 1);
      for (const p of st.papers) {
        const age = t - p.t0;
        if (age < 0 || age > 3.5) continue;
        const f = fl(age * 8);
        const x = Math.round(p.x + p.vx * age + Math.sin(age * 4 + p.ph) * 3);
        const y = Math.round(p.y - 12 * age + 14 * age * age * 0.5 + Math.sin(age * 6) * 2);
        const fr = f % 4;
        if (fr === 0) { rect(ctx, x, y, 6, 2, P.white); rect(ctx, x, y + 1, 6, 1, P.mist); }
        else if (fr === 1) { rect(ctx, x, y, 4, 3, P.white); rect(ctx, x + 1, y + 1, 2, 1, P.fog); }
        else if (fr === 2) { rect(ctx, x + 1, y - 1, 2, 5, P.mist); }
        else { rect(ctx, x, y, 5, 3, P.white); rect(ctx, x, y + 2, 5, 1, P.fog); }
      }
      // printer LED
      px(ctx, 327, 148, (stress > 0.5 && fl(t * 4) % 2) ? P.amber : P.green3);
    }

    // ---- robot vacuum
    {
      const v = st.vac;
      const x = Math.round(v.x), y = 292;
      rect(ctx, x - 6, y + 5, 14, 1, mix(P.ink, P.wood0, 0.3));
      rect(ctx, x - 5, y, 12, 5, P.ink);
      rect(ctx, x - 6, y + 1, 14, 3, P.ink);
      rect(ctx, x - 4, y + 1, 10, 1, P.steel);
      rect(ctx, x - 5, y + 2, 12, 1, P.slate);
      rect(ctx, x - 5, y + 3, 12, 1, P.fog);
      rect(ctx, x - 1, y + 1, 3, 1, P.fog);
      const led = v.bump > 0 ? (fl(t * 8) % 2 ? P.amber : P.ink) : (fl(t * 1.5) % 2 ? P.cyan : P.blue0);
      px(ctx, x + (v.dir > 0 ? 4 : -3), y + 1, led);
    }
  }

  function updateRuntime(t, dt, env) {
    const stress = clamp(env.stress || 0, 0, 1);
    // paper
    st.paperClock += dt * (0.04 + stress * 0.5);
    while (st.paperClock >= 1) {
      st.paperClock -= 1;
      st.papers.push({ t0: t, x: 312, y: 140, vx: (rr() < 0.5 ? -1 : 1) * (10 + rr() * 16), ph: rr() * 6 });
      if (st.papers.length > 8) st.papers.shift();
    }
    // vacuum: frame-stepped 1px moves
    const v = st.vac;
    if (v.pause > 0) { v.pause -= dt; if (v.pause <= 0 && v.bump > 0) { v.dir = -v.dir; v.bump = 0; } }
    else {
      v.acc = (v.acc || 0) + dt * 9;
      while (v.acc >= 1) { v.acc -= 1; v.x += v.dir; }
      if (v.x < 14 || v.x > 626 || rr() < dt * 0.06) { v.x = clamp(v.x, 14, 626); v.pause = 0.8 + rr() * 1.5; v.bump = 1; }
    }
  }

  // ================================================================ prewarm sprite caches (avoid first-use hitches)
  for (const cw of CO) {
    for (let ty = 0; ty < 3; ty++) for (let bob = 0; bob < 2; bob++) coSprite(cw, { arm: 'type', type: ty, bob });
  }
  coSprite(CO[0], { arm: 'sip', bob: 0 });
  coSprite(CO[1], { arm: 'chin', bob: 0 });
  {
    const [, scratch] = makeCanvas(W, H);
    for (let i = 0; i < 40; i++) {
      const tt = i * 0.37;
      drawMeeting(scratch, tt * 6.1, { meeting: true, nod: (i % 4) / 3 });
      drawLiving(scratch, tt * 3.3, { meeting: i % 2 === 0, danger: 0 }, K);
    }
    for (let i = 0; i < 16; i++) drawMeeting(scratch, 12 + i / 8, { meeting: true });
    st.papers.length = 0;
  }

  // ================================================================ API
  let lastK = K;
  return {
    draw(ctx, t, env = {}) {
      ctx.imageSmoothingEnabled = false;
      const d = env.dayT == null ? 0.2 : ((env.dayT % 1) + 1) % 1;
      const step = Math.round(d * 480) % 480;
      if (step !== skyStep) { skyStep = step; rebuildSky(step / 480); }
      const k = K;
      lastK = k;
      let dt = st.lastT == null ? 0 : clamp(t - st.lastT, 0, 0.1);
      st.lastT = t;
      updateRuntime(t, dt, env);

      ctx.save();
      drawSkyLayer(ctx, t, k, d);
      drawMeeting(ctx, t, env);
      ctx.drawImage(bg, 0, 0);
      // glass reflections
      ctx.globalAlpha = 0.07 + (1 - k.light) * 0.08;
      ctx.drawImage(glassWin, 0, 0);
      ctx.globalAlpha = env.meeting ? 0.12 : 0.2;
      ctx.drawImage(glassMeet, 0, 0);
      // floor window reflections
      ctx.globalAlpha = 0.05 + k.light * 0.12;
      ctx.drawImage(floorRefl, 0, 0);
      ctx.globalAlpha = 1;
      drawCoworkers(ctx, t, env, dt);
      drawLiving(ctx, t, env, k);
      ctx.restore();
    },

    drawForeground(ctx, t, env = {}) {
      const k = lastK;
      const danger = clamp(env.danger || 0, 0, 1);
      const night = 1 - k.light;
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      // ambient tint
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = k.amb;
      ctx.fillRect(0, 0, W, H);
      // additive lights
      ctx.globalCompositeOperation = 'lighter';
      const sp = sunPos(k.d);
      const right = clamp((SX + SW / 2 - sp.x) / 120, -1, 1); // sun on the left -> light slants right
      const shaftA = clamp(k.light - 0.25, 0, 1) * 0.9;
      if (shaftA > 0.01) {
        if (right > -0.2) { ctx.globalAlpha = shaftA * clamp(right + 0.2, 0, 1); ctx.drawImage(shafts[1], 0, 0); }
        if (right < 0.2) { ctx.globalAlpha = shaftA * clamp(0.2 - right, 0, 1); ctx.drawImage(shafts[0], 0, 0); }
      }
      LAMPS.forEach((L, i) => {
        const on = lampOn(i, t);
        if (!on) return;
        ctx.globalAlpha = (0.35 + night * 0.65) * on;
        ctx.drawImage(cone, L.x - 80, L.y + 6);
        ctx.drawImage(bulbGlow, L.x - 20, L.y - 14);
      });
      // monitor glow
      ctx.globalAlpha = 0.25 + night * 0.6;
      for (const mx of [254, 350, 470]) ctx.drawImage(monGlow, mx - 8, 139);
      if (env.meeting) { ctx.globalAlpha = 0.4 + night * 0.5; ctx.drawImage(monGlow, 13, 95); ctx.drawImage(monGlow, 20, 95); }
      // dust motes in light
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#4a3a24';
      const tq = fl(t * 10) / 10;
      for (let i = 0; i < 40; i++) {
        const L = LAMPS[i % LAMPS.length];
        const life = ((tq * (0.03 + hash(i) * 0.03) + hash(i + 50)) % 1);
        const yy = L.y + 14 + life * 140;
        const spread = 6 + (yy - L.y) * 0.3;
        const xx = L.x + (hash(i + 9) - 0.5) * 2 * spread + Math.sin(tq * 0.7 + i) * 4;
        if (((fl(tq * 3) + i) % 7) !== 0) ctx.fillRect(Math.round(xx), Math.round(yy), 1, 1);
      }
      if (shaftA > 0.05) {
        ctx.fillStyle = '#5a5040';
        for (let i = 0; i < 30; i++) {
          const wn = WINS[i % 2];
          const life = ((tq * (0.02 + hash(i + 300) * 0.02) + hash(i + 200)) % 1);
          const yy = GT + 30 + life * 200;
          const xx = wn.x0 + 10 + hash(i + 400) * (wn.x1 - wn.x0 - 20) + (yy - GT) * 0.3 * (right > 0 ? 1 : -1) + Math.sin(tq + i) * 3;
          ctx.fillRect(Math.round(xx), Math.round(yy), 1, 1);
        }
      }
      // alarm beacon beam
      if (danger > 0.02) {
        const f = fl(t * 12) % 8;
        ctx.globalAlpha = danger;
        ctx.drawImage(beamSprites[f], BEACON.x - 160, BEACON.y + 2 - 60);
        ctx.globalAlpha = danger * 0.6;
        ctx.drawImage(bulbGlow, BEACON.x - 20, BEACON.y - 18);
      }
      // red wash
      ctx.globalCompositeOperation = 'source-over';
      if (danger > 0.01) {
        const pulse = 0.5 + 0.5 * Math.sin(t * 6);
        ctx.globalAlpha = danger * (0.05 + 0.1 * pulse);
        ctx.fillStyle = P.red1;
        ctx.fillRect(0, 0, W, H);
      }
      // vignette
      ctx.globalAlpha = 1;
      ctx.drawImage(vignette, 0, 0);
      ctx.restore();
    },
  };
}
