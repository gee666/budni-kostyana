// Procedural sprites: people, pipeline machines, tasks, conveyor, the prod rack.
import { PAL, makeCanvas, rect, px, frame, line, disc, mix, shade, clamp, BAYER4 } from './gfx.js';
import { drawText } from './font.js';
import { BELT_Y, MODS, SPAWN_X, PROD_X } from './data.js';

const hash = (n) => {
  let x = Math.imul(n | 0, 0x9e3779b1) ^ 0x5bd1e995;
  x ^= x >>> 15; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13;
  return (x >>> 0) / 4294967296;
};

// ------------------------------------------------------------------ people

export const LOOKS = {
  kost: {
    top: PAL.orange, topD: '#b5501f', topL: PAL.amber, pants: PAL.slate, pantsD: PAL.night, shoes: PAL.white,
    hair: PAL.wood0, skin: PAL.skin2, skinD: PAL.skin1, phones: PAL.cyan, glasses: true, beard: true, hood: true,
  },
  junior: {
    top: PAL.green3, topD: PAL.green2, topL: PAL.lime, pants: PAL.blue0, pantsD: '#0d355e', shoes: PAL.red2,
    hair: PAL.amber, skin: PAL.skin3, skinD: PAL.skin2, cap: PAL.red2, thin: true,
  },
  boss: {
    top: PAL.night, topD: PAL.navy, topL: PAL.slate, pants: PAL.navy, pantsD: PAL.ink, shoes: PAL.wood1,
    hair: PAL.fog, skin: PAL.skin2, skinD: PAL.skin1, tie: PAL.red2, bald: true, wide: 2, mustache: true,
  },
};

export const PH = 47; // person height in px

// st: { dir, anim: idle|run|work|type|smash|talk|panic|cheer, t, k (0..1 action progress) }
export function drawPerson(ctx, x, y, L, st) {
  const dir = st.dir < 0 ? -1 : 1;
  const t = st.t || 0;
  const anim = st.anim || 'idle';
  const f = Math.floor(t * 12);
  x = Math.round(x); y = Math.round(y);

  const parts = [];
  const P = (ax, ay, w, h, c) => { parts.push([ax, ay, w, h, c]); };
  const r = Math.round;

  let bob = Math.floor(t * 2.2) % 2 ? 0 : -1;
  let legA = 0, legB = 0, liftA = 0, liftB = 0, hop = 0;
  if (anim === 'run') {
    const ph = ((f % 8) / 8) * Math.PI * 2;
    legA = r(Math.sin(ph) * 5); legB = -legA;
    liftA = Math.max(0, r(Math.cos(ph) * 4));
    liftB = Math.max(0, r(-Math.cos(ph) * 4));
    bob = f % 4 < 2 ? 0 : -1;
    hop = f % 4 === 1 ? -1 : 0;
  } else if (anim === 'cheer') {
    hop = f % 6 < 3 ? -4 : 0;
  } else if (anim === 'panic') {
    bob = f % 2 ? 0 : -1;
  }
  const w = (L.thin ? 12 : 14) + (L.wide || 0);
  const hl = Math.floor(w / 2);
  const ub = bob + hop;
  const sole = shade(L.shoes, -0.35);

  const leg = (bx, dx, lift, c) => {
    P(bx + r(dx * 0.3), -17 + hop, 5, 8, c);
    P(bx + r(dx * 0.7), -10 + hop, 5, 7 - lift, c);
    P(bx + dx, -3 - lift + hop, 7, 3, L.shoes);
    P(bx + dx, -1 - lift + hop, 7, 1, sole);
  };
  leg(-5, legA, liftA, L.pantsD);
  leg(0, legB, liftB, L.pants);

  const sy = -31 + ub;
  // back arm
  if (anim === 'run') { const sw = r(legB * 0.7); P(-3, sy + 1, 4, 5, L.topD); P(-3 + sw, sy + 5, 4, 6, L.topD); P(-3 + sw, sy + 11, 4, 2, L.skinD); }
  if (anim === 'cheer' || anim === 'panic') { const u = anim === 'panic' ? (f % 2) : 0; P(-hl - 1, sy - 10 + u, 4, 12, L.topD); P(-hl - 1, sy - 13 + u, 4, 3, L.skinD); }

  // torso
  if (L.hood) P(-hl - 2, -36 + ub, 6, 8, L.topD);
  P(-hl, -32 + ub, w, 17, L.top);
  P(-hl, -32 + ub, 3, 17, L.topD);
  P(-hl + 3, -32 + ub, w - 3, 1, L.topL);
  P(-hl, -17 + ub, w, 2, L.topD);
  if (L.hood) {
    P(0, -23 + ub, 6, 1, L.topD); P(0, -22 + ub, 1, 4, L.topD);
    P(hl - 3, -31 + ub, 1, 6, PAL.white); P(hl - 5, -31 + ub, 1, 4, PAL.white);
  }
  if (L.cap) { P(-1, -28 + ub, 6, 5, PAL.white); P(0, -27 + ub, 2, 2, PAL.red2); P(3, -26 + ub, 1, 2, PAL.blue1); }
  if (L.tie) {
    P(hl - 5, -32 + ub, 5, 4, PAL.white); P(hl - 4, -31 + ub, 3, 10, L.tie); P(hl - 4, -31 + ub, 1, 10, shade(L.tie, -0.3));
    P(hl - 7, -32 + ub, 1, 9, L.topD); P(hl, -27 + ub, 2, 9, L.top); P(-hl + 3, -20 + ub, w - 3, 1, L.topL);
  }

  // head
  const hy = -45 + ub;
  P(-5, hy, 12, 12, L.skin);
  P(-5, hy + 10, 12, 2, L.skinD);
  P(7, hy + 6, 1, 2, L.skin);
  if (L.bald) {
    P(-6, hy + 4, 3, 5, L.hair); P(0, hy, 4, 1, PAL.skin3);
  } else if (L.cap) {
    P(-6, hy - 2, 13, 5, L.cap); P(-10, hy + 1, 4, 2, L.cap); P(-1, hy - 2, 6, 1, shade(L.cap, 0.35));
    P(-6, hy + 3, 3, 5, L.hair); P(4, hy + 3, 3, 1, L.hair);
  } else {
    P(-6, hy - 1, 13, 4, L.hair); P(-6, hy + 2, 3, 7, L.hair); P(4, hy + 2, 3, 1, L.hair); P(-2, hy - 1, 6, 1, shade(L.hair, 0.2));
  }
  if (L.beard) { P(-2, hy + 9, 9, 4, L.hair); P(3, hy + 9, 3, 1, L.skin); }
  if (L.mustache) P(2, hy + 8, 6, 2, L.hair);
  const blink = hash(Math.floor(t * 8) + L.top.charCodeAt(1)) < 0.04;
  if (L.glasses) {
    P(1, hy + 3, 7, 6, PAL.ink); P(2, hy + 4, 5, 4, anim === 'panic' ? PAL.white : PAL.mist); P(-5, hy + 5, 6, 1, PAL.ink);
    if (!blink) P(4, hy + 5, 2, 2, PAL.ink);
  } else if (blink) P(3, hy + 7, 2, 1, PAL.ink);
  else { P(3, hy + 5, 2, 3, PAL.ink); P(3, hy + 5, 1, 1, PAL.white); }
  if ((anim === 'talk' || anim === 'panic' || anim === 'cheer') && f % 4 < 2) P(4, hy + 10, 3, L.beard ? 1 : 2, PAL.ink);
  else if (!L.beard && !L.mustache) P(4, hy + 10, 3, 1, L.skinD);
  if (L.phones) {
    P(-5, hy - 2, 9, 1, PAL.steel); P(-6, hy - 1, 1, 5, PAL.steel);
    P(-4, hy + 3, 4, 7, L.phones); P(-4, hy + 3, 1, 7, PAL.blue1); P(-2, hy + 5, 1, 3, PAL.white);
  }

  // front arm
  const armC = shade(L.top, -0.12);
  const k = clamp(st.k || 0, 0, 1);
  if (anim === 'run') {
    const sw = r(legA * 0.7);
    P(-2, sy, 4, 6, armC); P(-2 + sw, sy + 5, 4, 6, armC); P(-2 + sw, sy + 11, 4, 3, L.skin);
  } else if (anim === 'work') {
    const u = f % 4 < 2 ? 0 : 3;
    P(1, sy, 4, 4, armC); P(4, sy - 8 - u, 4, 11, armC); P(4, sy - 11 - u, 4, 3, L.skin);
    P(5, sy - 18 - u, 2, 7, PAL.mist); P(4, sy - 20 - u, 4, 3, PAL.fog); P(5, sy - 20 - u, 2, 1, PAL.ink);
  } else if (anim === 'type') {
    P(1, sy + 1, 4, 4, armC); P(2, sy + 5, 9, 4, armC); P(11, sy + 5 + (f % 2), 3, 3, L.skin);
    P(9, sy + 9, 12, 2, PAL.fog); P(20, sy - 1, 2, 10, PAL.fog); P(19, sy, 1, 8, f % 3 ? PAL.cyan : PAL.white);
  } else if (anim === 'smash') {
    if (k < 0.55) {
      P(2, sy - 11, 4, 12, armC); P(2, sy - 14, 4, 3, L.skin);
      P(-5, sy - 19, 16, 4, PAL.mist); P(-5, sy - 16, 16, 1, PAL.steel);
      for (let i = 0; i < 5; i++) P(-4 + i * 3, sy - 18, 2, 1, PAL.slate);
    } else {
      P(2, sy, 4, 4, armC); P(5, sy + 2, 9, 4, armC); P(14, sy + 2, 3, 4, L.skin);
      P(16, sy - 6, 4, 16, PAL.mist); P(19, sy - 6, 1, 16, PAL.steel);
      for (let i = 0; i < 5; i++) P(17, sy - 5 + i * 3, 1, 2, PAL.slate);
    }
  } else if (anim === 'talk') {
    const u = f % 6 < 3 ? 0 : 2;
    P(1, sy, 4, 4, armC); P(4, sy - 1 - u, 8, 4, armC); P(12, sy - 2 - u, 3, 4, L.skin);
  } else if (anim === 'panic') {
    const u = f % 2;
    P(8, sy - 9 - u, 4, 11, armC); P(8, sy - 12 - u, 4, 3, L.skin);
  } else if (anim === 'cheer') {
    P(1, sy - 10, 4, 12, armC); P(1, sy - 13, 4, 3, L.skin);
  } else {
    P(-2, sy, 4, 11, armC); P(-2, sy + 11, 4, 3, L.skin);
  }

  ctx.fillStyle = 'rgba(20,18,31,0.35)';
  ctx.fillRect(x - 10, y, 20, 2);
  ctx.fillRect(x - 7, y + 2, 14, 1);

  const X = (ax, bw) => (dir > 0 ? x + ax : x - ax - bw + 1);
  ctx.fillStyle = PAL.ink;
  for (const p of parts) ctx.fillRect(X(p[0], p[2]) - 1, y + p[1] - 1, p[2] + 2, p[3] + 2);
  for (const p of parts) { ctx.fillStyle = p[4]; ctx.fillRect(X(p[0], p[2]), y + p[1], p[2], p[3]); }
}

// ------------------------------------------------------------------ machines

const RAMPS = {
  agent: { d: '#0f3d6e', m: '#1f6fb5', l: '#3fa7e6', h: PAL.cyan },
  linter: { d: PAL.green1, m: PAL.green2, l: PAL.green3, h: PAL.lime },
  unit: { d: '#17525a', m: '#23887f', l: '#4cc9b0', h: '#b6f5e4' },
  guard: { d: PAL.violet0, m: PAL.violet1, l: PAL.violet2, h: PAL.violet3 },
  valid: { d: PAL.plum, m: PAL.pink, l: PAL.rose, h: '#ffd1d1' },
  e2e: { d: '#8a3b1c', m: '#d9661f', l: PAL.amber, h: PAL.yellow },
};
export const MOD_COLOR = Object.fromEntries(Object.entries(RAMPS).map(([k, v]) => [k, v.l]));

const MW = 52, MH = 72;
export const MACHINE_TOP = BELT_Y - 52;
const baseCache = {};

function buildBase(type) {
  const R = RAMPS[type];
  const [c, g] = makeCanvas(MW, MH);
  for (const x0 of [2, 42]) {
    rect(g, x0 - 1, 34, 10, 34, PAL.ink);
    rect(g, x0, 35, 8, 33, R.m);
    rect(g, x0, 35, 2, 33, R.l);
    rect(g, x0 + 6, 35, 2, 33, R.d);
    for (let y = 41; y < 66; y += 7) { rect(g, x0, y, 8, 1, R.d); rect(g, x0, y + 1, 6, 1, R.l); }
    if (type === 'guard') {
      for (let y = 44; y < 62; y++) for (let x = 0; x < 8; x++) px(g, x0 + x, y, ((x + y) >> 2) & 1 ? PAL.yellow : PAL.ink);
    }
    rect(g, x0 - 2, 67, 12, 5, PAL.ink);
    rect(g, x0 - 1, 68, 10, 3, R.d);
    rect(g, x0 - 1, 68, 10, 1, R.m);
  }
  // housing with clipped corners
  rect(g, 2, 5, 48, 33, PAL.ink); rect(g, 1, 7, 50, 29, PAL.ink);
  rect(g, 3, 6, 46, 31, R.m); rect(g, 2, 8, 48, 27, R.m);
  rect(g, 3, 6, 46, 2, R.l); rect(g, 2, 8, 2, 25, R.l); rect(g, 5, 7, 20, 1, R.h);
  rect(g, 3, 34, 46, 3, R.d); rect(g, 48, 9, 2, 26, R.d);
  // dithered falloff on the lower half
  g.fillStyle = R.d;
  for (let y = 26; y < 34; y++) for (let x = 4; x < 48; x++) if (BAYER4[(y & 3) * 4 + (x & 3)] < (y - 25)) g.fillRect(x, y, 1, 1);
  // screen
  rect(g, 7, 11, 38, 16, PAL.ink); rect(g, 8, 12, 36, 14, PAL.navy);
  rect(g, 6, 11, 1, 16, R.d); rect(g, 7, 27, 38, 1, R.l);
  // name plate
  rect(g, 8, 29, 36, 7, PAL.ink);
  rect(g, 9, 30, 34, 5, mix(R.d, PAL.ink, 0.5));
  drawText(g, MODS[type].tag, 26, 30, { font: 'tiny', align: 'center', color: R.h });
  for (const [rx, ry] of [[4, 10], [46, 10]]) { px(g, rx, ry, R.d); px(g, rx, ry - 1, R.h); }
  return c;
}

function base(type) { return baseCache[type] || (baseCache[type] = buildBase(type)); }

// dark interior behind the opening, drawn before tasks so they pass "through" the machine
export function drawMachineBack(ctx, cx) {
  rect(ctx, cx - 16, BELT_Y - 17, 32, 17, 'rgba(20,18,31,0.72)');
}

// m: { type, fault, faultT, hit, born }, o: { alpha, t }
export function drawMachine(ctx, cx, m, t, alpha = 1) {
  const type = m.type;
  const R = RAMPS[type];
  const f = Math.floor(t * 12);
  const fault = !!m.fault;
  const since = t - (m.hit ?? -9);
  const hitK = since >= 0 && since < 0.28 ? 1 - since / 0.28 : 0;
  const age = t - (m.born ?? -9);
  let ox = Math.round(cx) - 26, oy = MACHINE_TOP;
  if (age >= 0 && age < 0.22) oy -= Math.round((1 - age / 0.22) * 10);
  if (fault && type === 'agent') { ox += f % 2 ? 1 : -1; oy += f % 3 === 0 ? 1 : 0; }
  if (hitK > 0.5) oy += 1;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.drawImage(base(type), ox, oy);
  const sx = ox + 8, sy = oy + 12; // 36x14 screen

  // status led
  rect(ctx, ox + 44, oy + 8, 3, 2, fault ? (f % 4 < 2 ? PAL.red2 : PAL.red0) : hitK > 0 ? PAL.white : PAL.green3);

  if (type === 'agent') {
    // antenna
    rect(ctx, ox + 25, oy + 0, 2, 6, PAL.ink); rect(ctx, ox + 25, oy + 1, 1, 5, PAL.fog);
    const bulbOn = fault ? f % 2 === 0 : f % 12 < 6;
    rect(ctx, ox + 23, oy - 3, 6, 5, PAL.ink);
    rect(ctx, ox + 24, oy - 2, 4, 3, fault ? (bulbOn ? PAL.red2 : PAL.red0) : (bulbOn ? PAL.cyan : PAL.blue0));
    if (bulbOn) px(ctx, ox + 24, oy - 2, PAL.white);
    // arms
    const punch = Math.round(hitK * 7);
    for (const ax of [13, 37]) {
      rect(ctx, ox + ax - 1, oy + 37, 3, 4 + punch, PAL.ink);
      rect(ctx, ox + ax, oy + 37, 1, 3 + punch, PAL.fog);
      rect(ctx, ox + ax - 2, oy + 40 + punch, 5, 3, PAL.ink);
      rect(ctx, ox + ax - 1, oy + 40 + punch, 3, 2, fault ? PAL.red2 : PAL.mist);
    }
    if (!fault) {
      const look = Math.round(Math.sin(t * 0.9) * 1.4);
      const blink = hash(Math.floor(t * 6) + (m.born * 7 | 0)) < 0.05;
      const eh = blink || hitK > 0 ? 2 : 6;
      for (const ex of [7, 23]) {
        rect(ctx, sx + ex, sy + 3 + (6 - eh), 6, eh, PAL.cyan);
        if (eh > 2) { rect(ctx, sx + ex + 2 + look, sy + 5, 2, 3, PAL.navy); px(ctx, sx + ex + 1, sy + 4, PAL.white); }
      }
      if (hitK > 0) rect(ctx, sx + 14, sy + 10, 8, 3, PAL.cyan); else rect(ctx, sx + 15, sy + 11, 6 + (f % 24 < 2 ? 1 : 0), 1, PAL.cyan);
      // scanlines
      ctx.fillStyle = 'rgba(44,232,245,0.10)';
      for (let y = 0; y < 14; y += 2) ctx.fillRect(sx, sy + y, 36, 1);
    } else {
      rect(ctx, sx, sy, 36, 14, f % 6 < 1 ? PAL.red1 : PAL.red0);
      for (const ex of [7, 23]) {
        line(ctx, sx + ex, sy + 2, sx + ex + 5, sy + 7, PAL.yellow);
        line(ctx, sx + ex + 5, sy + 2, sx + ex, sy + 7, PAL.yellow);
      }
      for (let i = 0; i < 9; i++) px(ctx, sx + 13 + i, sy + 11 + ((i + f) % 2), PAL.yellow);
      for (let i = 0; i < 3; i++) {
        const gy = Math.floor(hash(f * 3 + i) * 13), gw = 6 + Math.floor(hash(f * 5 + i) * 20), gx = Math.floor(hash(f * 7 + i) * (36 - gw));
        rect(ctx, sx + gx, sy + gy, gw, 1, i % 2 ? PAL.rose : PAL.cyan);
      }
    }
  } else if (fault) {
    for (let i = 0; i < 46; i++) {
      const nx = Math.floor(hash(f * 91 + i) * 36), ny = Math.floor(hash(f * 53 + i * 3) * 14);
      px(ctx, sx + nx, sy + ny, i % 3 ? PAL.slate : PAL.fog);
    }
    if (f % 6 < 4) { rect(ctx, sx + 16, sy + 2, 4, 7, PAL.red2); rect(ctx, sx + 16, sy + 10, 4, 3, PAL.red2); }
  } else if (type === 'linter') {
    const scroll = Math.floor(t * 5);
    for (let r = 0; r < 5; r++) {
      const id = scroll + r;
      const indent = Math.floor(hash(id) * 3) * 3;
      const len = 6 + Math.floor(hash(id * 3 + 1) * 18);
      rect(ctx, sx + 2 + indent, sy + 1 + r * 3 - 0, len, 1, hash(id * 5) < 0.3 ? PAL.lime : hash(id * 7) < 0.5 ? PAL.fog : PAL.green3);
      if (hash(id * 11) < 0.25 && r > 1) for (let i = 0; i < len; i += 2) px(ctx, sx + 2 + indent + i, sy + 2 + r * 3, PAL.red2);
    }
    rect(ctx, sx + 33, sy + 1, 2, 12, hitK > 0 ? PAL.white : PAL.green1);
    for (let i = 0; i < 15; i++) {
      const bl = 2 + ((i + f) % 3 === 0 ? 2 : (i + f) % 3 === 1 ? 1 : 0) + Math.round(hitK * 3);
      rect(ctx, ox + 11 + i * 2, oy + 37, 1, bl, i % 2 ? PAL.green3 : PAL.lime);
    }
  } else if (type === 'unit') {
    const prog = Math.floor(t * 7 + (m.born || 0) * 3) % 16;
    for (let i = 0; i < 12; i++) {
      const dx = sx + 2 + (i % 6) * 6, dy = sy + 2 + Math.floor(i / 6) * 6;
      const col = hitK > 0.5 ? PAL.white : i < prog ? PAL.green3 : i === prog ? (f % 2 ? PAL.yellow : PAL.amber) : PAL.slate;
      rect(ctx, dx, dy, 4, 4, col);
      if (i < prog && hitK <= 0.5) px(ctx, dx, dy, PAL.lime);
    }
    const punch = Math.round(hitK * 8);
    rect(ctx, ox + 22, oy + 37, 8, 3 + punch, PAL.ink); rect(ctx, ox + 23, oy + 37, 6, 2 + punch, PAL.fog); rect(ctx, ox + 23, oy + 37, 2, 2 + punch, PAL.mist);
    rect(ctx, ox + 18, oy + 39 + punch, 16, 4, PAL.ink); rect(ctx, ox + 19, oy + 40 + punch, 14, 2, R.l);
  } else if (type === 'e2e') {
    rect(ctx, sx + 1, sy + 1, 34, 12, PAL.slate);
    rect(ctx, sx + 1, sy + 1, 34, 3, PAL.night);
    px(ctx, sx + 2, sy + 2, PAL.red2); px(ctx, sx + 4, sy + 2, PAL.amber); px(ctx, sx + 6, sy + 2, PAL.green3);
    rect(ctx, sx + 10, sy + 2, 22, 1, PAL.steel);
    rect(ctx, sx + 3, sy + 5, 10, 5, PAL.steel); rect(ctx, sx + 15, sy + 5, 18, 1, PAL.fog); rect(ctx, sx + 15, sy + 7, 12, 1, PAL.fog);
    const step = Math.floor(t * 1.5) % 4;
    const bx = sx + 15 + step * 2, by = sy + 9;
    rect(ctx, sx + 15, sy + 9, 9, 2, step === 3 ? PAL.green3 : PAL.amber);
    const cxp = sx + 6 + ((t * 1.5) % 4) * 6, cyp = sy + 6 + Math.round(Math.sin(t * 3) * 2);
    rect(ctx, cxp, cyp, 1, 4, PAL.white); rect(ctx, cxp + 1, cyp + 1, 1, 2, PAL.white); px(ctx, cxp + 2, cyp + 2, PAL.white);
    void bx; void by;
    rect(ctx, sx + 1, sy + 12, Math.round(34 * ((t * 0.375) % 1)), 1, PAL.yellow);
    // dishes on top
    for (const ax of [8, 40]) {
      rect(ctx, ox + ax, oy + 1, 3, 5, PAL.ink); px(ctx, ox + ax + 1, oy + 2, PAL.fog); px(ctx, ox + ax + 1, oy + 3, PAL.fog); px(ctx, ox + ax + 1, oy + 4, PAL.fog);
      rect(ctx, ox + ax - 2, oy - 1, 7, 3, PAL.ink); rect(ctx, ox + ax - 1, oy, 5, 1, f % 8 < 4 ? PAL.amber : PAL.yellow);
    }
    // laser curtain
    for (let i = 0; i < 5; i++) {
      const on = hash(f * 13 + i) > 0.25 || hitK > 0;
      ctx.fillStyle = on ? (hitK > 0 ? 'rgba(255,255,255,0.9)' : 'rgba(254,174,52,0.75)') : 'rgba(254,174,52,0.25)';
      ctx.fillRect(ox + 13 + i * 6, oy + 37, 1, 15);
      px(ctx, ox + 13 + i * 6, oy + 37, PAL.yellow);
    }
  } else if (type === 'guard') {
    const pulse = f % 12 < 6;
    const rows = [10, 12, 12, 12, 12, 10, 10, 8, 6, 4, 2];
    for (let i = 0; i < rows.length; i++) rect(ctx, sx + 18 - rows[i] / 2, sy + 1 + i, rows[i], 1, i < 2 ? R.h : pulse || hitK > 0 ? R.l : R.m);
    rect(ctx, sx + 17, sy + 3, 2, 6, hitK > 0 ? PAL.white : PAL.navy);
    rect(ctx, sx + 15, sy + 5, 6, 2, hitK > 0 ? PAL.white : PAL.navy);
    for (let i = 0; i < 3; i++) {
      const o = (f + i * 2) % 6;
      const cl = i === 0 ? R.h : R.m;
      px(ctx, sx + 2 + o, sy + 6, cl); px(ctx, sx + 1 + o, sy + 5, cl); px(ctx, sx + 1 + o, sy + 7, cl);
      px(ctx, sx + 33 - o, sy + 6, cl); px(ctx, sx + 34 - o, sy + 5, cl); px(ctx, sx + 34 - o, sy + 7, cl);
    }
    for (let i = 0; i < 16; i++) {
      const h = 6 + Math.round(Math.sin(t * 6 + i * 0.9) * 3 + Math.sin(t * 11 + i * 2.1) * 2) + Math.round(hitK * 4);
      ctx.fillStyle = i % 2 ? 'rgba(142,95,216,0.55)' : 'rgba(201,166,255,0.45)';
      ctx.fillRect(ox + 11 + i * 2, oy + 37, 1, clamp(h, 2, 15));
      if (hitK > 0) { ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.fillRect(ox + 11 + i * 2, oy + 37, 1, 15); }
    }
  } else if (type === 'valid') {
    const b = hitK > 0 ? PAL.white : R.l;
    // { }
    rect(ctx, sx + 6, sy + 2, 2, 1, b); rect(ctx, sx + 5, sy + 3, 1, 3, b); px(ctx, sx + 4, sy + 6, b); rect(ctx, sx + 5, sy + 7, 1, 3, b); rect(ctx, sx + 6, sy + 10, 2, 1, b);
    rect(ctx, sx + 28, sy + 2, 2, 1, b); rect(ctx, sx + 30, sy + 3, 1, 3, b); px(ctx, sx + 31, sy + 6, b); rect(ctx, sx + 30, sy + 7, 1, 3, b); rect(ctx, sx + 28, sy + 10, 2, 1, b);
    const ph = Math.floor(t * 4) % 8;
    if (ph < 4) { for (let i = 0; i <= ph && i < 3; i++) rect(ctx, sx + 13 + i * 4, sy + 6, 2, 2, PAL.fog); }
    else { line(ctx, sx + 13, sy + 7, sx + 16, sy + 10, PAL.green3); line(ctx, sx + 16, sy + 10, sx + 23, sy + 3, PAL.green3); line(ctx, sx + 13, sy + 6, sx + 16, sy + 9, PAL.lime); }
    const tri = Math.abs(((t * 1.2) % 2) - 1);
    const ly = oy + 38 + Math.round(tri * 12);
    ctx.fillStyle = 'rgba(246,117,122,0.25)'; ctx.fillRect(ox + 11, ly - 1, 30, 3);
    rect(ctx, ox + 11, ly, 30, 1, hitK > 0 ? PAL.white : PAL.rose);
  }
  ctx.restore();
}

// Top part of a machine for inventory cards and info panels.
export function drawMachineIcon(ctx, x, y, type, t, fault = false) {
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y - 4, 52, 42); ctx.clip();
  drawMachine(ctx, x + 26, { type, fault, hit: -9, born: -9, faultT: 0 }, t);
  ctx.restore();
}
// drawMachine always draws at MACHINE_TOP, so icons are rendered through a translate.
export function drawMachineAt(ctx, x, y, type, t, fault = false, crop = 42) {
  ctx.save();
  ctx.translate(x, y - MACHINE_TOP);
  ctx.beginPath(); ctx.rect(-1, MACHINE_TOP - 4, 54, crop + 4); ctx.clip();
  drawMachine(ctx, 26, { type, fault, hit: -9, born: -9, faultT: 0 }, t);
  ctx.restore();
}

// ------------------------------------------------------------------ tasks

const BOX = [
  { d: PAL.slate, m: PAL.steel, l: PAL.fog, t: PAL.night },
  { d: PAL.blue0, m: PAL.blue1, l: PAL.cyan, t: PAL.white },
  { d: PAL.green1, m: PAL.green2, l: PAL.green3, t: PAL.lime },
  { d: '#a85a14', m: PAL.amber, l: PAL.yellow, t: PAL.white },
  { d: PAL.amber, m: PAL.yellow, l: PAL.white, t: PAL.orange },
];

export function drawBug(ctx, x, y, size, t, id = 0) {
  const f = Math.floor(t * 14 + id);
  const big = size >= 4 ? 1 : 0;
  const w = 9 + big * 2, h = 6 + big;
  const bx = Math.round(x - w / 2), by = Math.round(y - h);
  // legs
  for (let i = 0; i < 3; i++) {
    const lx = bx + 1 + i * (3 + big);
    const up = (f + i) % 2;
    rect(ctx, lx, by - 1 - up, 1, 2, PAL.ink); rect(ctx, lx - 1, by - 2 - up, 1, 1, PAL.ink);
    rect(ctx, lx, by + h - 1, 1, 2 + up, PAL.ink);
  }
  rect(ctx, bx - 1, by, w + 2, h, PAL.ink); rect(ctx, bx, by - 1, w, h + 2, PAL.ink);
  rect(ctx, bx, by, w, h, PAL.red2);
  rect(ctx, bx, by, w, 2, PAL.rose); rect(ctx, bx, by + h - 2, w, 2, PAL.red1);
  rect(ctx, bx + Math.floor(w / 2), by, 1, h, PAL.red0);
  px(ctx, bx + 2, by + 3, PAL.red0); px(ctx, bx + w - 3, by + 2, PAL.red0);
  // head
  rect(ctx, bx + w, by + 1, 3, h - 2, PAL.ink);
  px(ctx, bx + w + 1, by + 1, PAL.white); px(ctx, bx + w + 1, by + h - 2, PAL.white);
  px(ctx, bx + w + 3, by - (f % 2), PAL.ink); px(ctx, bx + w + 3, by + h - 1 + (f % 2), PAL.ink);
}

export function drawHallu(ctx, x, y, size, t, id = 0) {
  const f = Math.floor(t * 12 + id);
  const cols = [PAL.violet2, PAL.pink, PAL.cyan, PAL.violet3];
  const r = 5 + (size >= 4 ? 1 : 0);
  const cx = Math.round(x), cy = Math.round(y - r - 1 + Math.sin(t * 5 + id) * 1.5);
  disc(ctx, cx, cy, r + 1, PAL.ink);
  disc(ctx, cx, cy, r, PAL.violet1);
  for (let i = 0; i < 10; i++) {
    const a = t * 4 + i * 0.7, rr = (i / 10) * r;
    px(ctx, cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, cols[(i + f) % 4]);
  }
  rect(ctx, cx - 1, cy - 1, 3, 3, PAL.white); px(ctx, cx + (f % 3) - 1, cy, PAL.ink);
  for (let i = 0; i < 2; i++) {
    const gy = cy - r + Math.floor(hash(f * 7 + i + id) * (r * 2));
    rect(ctx, cx - r - 2 + Math.floor(hash(f * 3 + i) * 4), gy, r * 2 + 2, 1, cols[(f + i) % 4]);
  }
}

export function drawPacket(ctx, p, t, scale = 1) {
  const B = BOX[clamp(p.val, 0, 4)];
  const x = Math.round(p.x) - 6;
  const jig = p.bad === 'hallu' ? (Math.floor(t * 12 + p.id) % 3) - 1 : 0;
  const y = BELT_Y - 10 + (Math.floor(p.x / 9) % 2 ? 0 : 0);
  rect(ctx, x - 1 + jig, y - 1, 14, 12, PAL.ink);
  rect(ctx, x + jig, y, 12, 10, B.m);
  rect(ctx, x + jig, y, 12, 2, B.l);
  rect(ctx, x + 10 + jig, y + 2, 2, 8, B.d);
  rect(ctx, x + jig, y + 8, 12, 2, B.d);
  rect(ctx, x + 5 + jig, y, 2, 10, B.t);
  if (p.val >= 1) for (let i = 0; i < p.val; i++) px(ctx, x + 1 + i * 2 + (i >= 2 ? 3 : 0) + jig, y + 5, B.t);
  if (p.val >= 4) {
    const s = Math.floor(t * 8 + p.id) % 6;
    px(ctx, x + s * 2, y - 2, PAL.white); px(ctx, x + 11 - s, y + 3, PAL.white);
  }
  if (p.val === 0 && !p.bad) { rect(ctx, x + 2, y + 4, 2, 1, B.t); rect(ctx, x + 8, y + 6, 2, 1, B.t); }
  void scale;
  if (p.bad === 'bug') {
    drawBug(ctx, p.x, y, p.size, t, p.id);
  } else if (p.bad === 'hallu') {
    drawHallu(ctx, p.x, y, p.size, t, p.id);
  }
  if (p.bad) {
    const by = y - (p.bad === 'bug' ? 17 : 22);
    const col = p.bad === 'bug' ? PAL.red2 : PAL.violet2;
    rect(ctx, p.x - 4, by - 1, 9, 9, PAL.ink);
    rect(ctx, p.x - 3, by, 7, 7, col);
    drawText(ctx, String(p.size), Math.round(p.x) + 1, by, { align: 'center', color: PAL.white });
  }
}

// ------------------------------------------------------------------ conveyor, chute, prod

export const BELT_X0 = 30, BELT_X1 = PROD_X + 6;

export function drawConveyor(ctx, t, off) {
  const y = BELT_Y;
  // legs and floor shadow
  for (let x = BELT_X0 + 36; x < BELT_X1 - 10; x += 60) {
    ctx.fillStyle = 'rgba(20,18,31,0.3)'; ctx.fillRect(x - 8, 250, 20, 3);
    rect(ctx, x - 1, y + 14, 6, 38, PAL.ink);
    rect(ctx, x, y + 14, 4, 37, PAL.slate); rect(ctx, x, y + 14, 1, 37, PAL.steel);
    rect(ctx, x - 3, 249, 10, 3, PAL.ink); rect(ctx, x - 2, 249, 8, 2, PAL.steel);
  }
  ctx.fillStyle = 'rgba(20,18,31,0.25)'; ctx.fillRect(BELT_X0, y + 17, BELT_X1 - BELT_X0, 3);
  // frame
  rect(ctx, BELT_X0 - 1, y - 1, BELT_X1 - BELT_X0 + 2, 17, PAL.ink);
  rect(ctx, BELT_X0, y + 5, BELT_X1 - BELT_X0, 10, PAL.slate);
  rect(ctx, BELT_X0, y + 5, BELT_X1 - BELT_X0, 1, PAL.steel);
  rect(ctx, BELT_X0, y + 13, BELT_X1 - BELT_X0, 2, PAL.night);
  // belt surface
  rect(ctx, BELT_X0, y, BELT_X1 - BELT_X0, 5, PAL.night);
  rect(ctx, BELT_X0, y, BELT_X1 - BELT_X0, 1, PAL.steel);
  const o = Math.floor(off) % 8;
  ctx.fillStyle = PAL.ink;
  for (let x = BELT_X0 + o; x < BELT_X1; x += 8) ctx.fillRect(x, y + 1, 1, 4);
  ctx.fillStyle = PAL.slate;
  for (let x = BELT_X0 + o + 1; x < BELT_X1; x += 8) ctx.fillRect(x, y + 1, 1, 1);
  // rollers
  const rot = Math.floor(off / 3) % 4;
  for (let x = BELT_X0 + 8; x < BELT_X1 - 4; x += 20) {
    disc(ctx, x, y + 9, 3, PAL.ink); disc(ctx, x, y + 9, 2, PAL.steel);
    const d = [[0, -1], [1, 0], [0, 1], [-1, 0]][rot];
    px(ctx, x + d[0], y + 9 + d[1], PAL.white); px(ctx, x, y + 9, PAL.night);
  }
  // direction chevrons on the frame
  for (let x = BELT_X0 + 18; x < BELT_X1 - 10; x += 20) {
    const lit = Math.floor(t * 6) % 6 === Math.floor((x - BELT_X0) / 20) % 6;
    const c = lit ? PAL.amber : PAL.steel;
    px(ctx, x, y + 8, c); px(ctx, x + 1, y + 9, c); px(ctx, x, y + 10, c);
  }
}

export function drawSlotMarker(ctx, cx, state, t) {
  // state: 'empty' | 'locked' | 'hover' | 'bad'
  const y0 = MACHINE_TOP + 8, y1 = BELT_Y + 14;
  if (state === 'locked') {
    for (let i = 0; i < 44; i++) {
      const xx = cx - 22 + i;
      const c = ((i >> 2) & 1) ? PAL.yellow : PAL.ink;
      px(ctx, xx, BELT_Y + 8, c); px(ctx, xx, BELT_Y + 9, c); px(ctx, xx, BELT_Y + 10, c);
    }
    rect(ctx, cx - 5, BELT_Y - 12, 10, 9, PAL.ink); rect(ctx, cx - 4, BELT_Y - 11, 8, 7, PAL.steel);
    rect(ctx, cx - 3, BELT_Y - 16, 6, 5, PAL.ink);
    rect(ctx, cx - 3, BELT_Y - 16, 1, 5, PAL.fog); rect(ctx, cx + 2, BELT_Y - 16, 1, 5, PAL.fog); rect(ctx, cx - 3, BELT_Y - 17, 6, 1, PAL.fog);
    px(ctx, cx, BELT_Y - 8, PAL.ink); px(ctx, cx, BELT_Y - 7, PAL.ink);
    return;
  }
  const pulse = state === 'hover' ? 1 : 0.35 + 0.2 * Math.sin(t * 3 + cx);
  const col = state === 'bad' ? PAL.red2 : state === 'hover' ? PAL.white : PAL.mist;
  ctx.save();
  ctx.globalAlpha = state === 'empty' ? pulse : 0.95;
  ctx.fillStyle = col;
  const x0 = cx - 24, x1 = cx + 23;
  for (const [bx, by, sxn, syn] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]]) {
    ctx.fillRect(sxn > 0 ? bx : bx - 5, by, 6, 1);
    ctx.fillRect(bx, syn > 0 ? by : by - 5, 1, 6);
  }
  // plus sign
  if (state !== 'bad') { ctx.fillRect(cx - 3, BELT_Y - 22, 7, 1); ctx.fillRect(cx, BELT_Y - 25, 1, 7); }
  ctx.restore();
}

export function drawChute(ctx, t, pulse) {
  const x = 8, y = BELT_Y - 46;
  // body
  rect(ctx, x - 1, y - 1, 52, 64, PAL.ink);
  rect(ctx, x, y, 50, 62, PAL.slate);
  rect(ctx, x, y, 50, 2, PAL.fog); rect(ctx, x, y, 2, 62, PAL.steel);
  rect(ctx, x + 46, y + 2, 4, 60, PAL.night); rect(ctx, x, y + 56, 50, 6, PAL.night);
  for (let i = 0; i < 4; i++) rect(ctx, x + 6, y + 30 + i * 4, 20, 1, PAL.night);
  // sign
  rect(ctx, x + 4, y + 5, 42, 11, PAL.ink); rect(ctx, x + 5, y + 6, 40, 9, PAL.navy);
  drawText(ctx, 'БЭКЛОГ', x + 25, y + 8, { font: 'tiny', align: 'center', color: Math.floor(t * 2) % 2 ? PAL.amber : PAL.yellow });
  // paper stack on top
  for (let i = 0; i < 5; i++) {
    const wob = i === 4 ? Math.round(Math.sin(t * 3) * 1) : 0;
    rect(ctx, x + 8 + (i % 2) * 2 + wob, y - 4 - i * 3, 30, 3, PAL.ink);
    rect(ctx, x + 9 + (i % 2) * 2 + wob, y - 4 - i * 3, 28, 2, i % 2 ? PAL.mist : PAL.white);
    rect(ctx, x + 12 + (i % 2) * 2 + wob, y - 3 - i * 3, 12, 1, PAL.fog);
  }
  // mouth
  rect(ctx, x + 30, y + 28, 22, 20, PAL.ink);
  rect(ctx, x + 32, y + 30, 20, 16, PAL.navy);
  const flap = Math.round(clamp(pulse, 0, 1) * 6);
  rect(ctx, x + 32, y + 30, 20, 8 - flap, PAL.steel); rect(ctx, x + 32, y + 37 - flap, 20, 1, PAL.fog);
  for (let i = 0; i < 4; i++) px(ctx, x + 35 + i * 4, y + 33 - Math.min(flap, 2), PAL.night);
  // lamp
  rect(ctx, x + 36, y + 20, 8, 5, PAL.ink);
  rect(ctx, x + 37, y + 21, 6, 3, pulse > 0.2 ? PAL.lime : PAL.green2);
}

export const PROD_RECT = { x: PROD_X + 6, y: 112, w: 72, h: 138 };

// hp01 in 0..1, flash: >0 good delivery, <0 damage
export function drawProd(ctx, t, hp01, flash) {
  const f = Math.floor(t * 10);
  const shake = flash < -0.3 ? (f % 2 ? 1 : -1) : 0;
  const x = PROD_RECT.x + shake, y = PROD_RECT.y, w = PROD_RECT.w, h = PROD_RECT.h;
  ctx.fillStyle = 'rgba(20,18,31,0.35)'; ctx.fillRect(x - 4, y + h - 1, w + 6, 4);
  rect(ctx, x - 1, y - 1, w + 2, h + 2, PAL.ink);
  rect(ctx, x, y, w, h, PAL.night);
  rect(ctx, x, y, w, 2, PAL.steel); rect(ctx, x, y, 2, h, PAL.slate);
  rect(ctx, x + w - 4, y + 2, 4, h - 2, PAL.navy);
  // sign
  rect(ctx, x + 6, y + 5, w - 14, 17, PAL.ink);
  const bad = hp01 < 0.3, warn = hp01 < 0.6;
  const signCol = bad ? (f % 4 < 2 ? PAL.red2 : PAL.red0) : warn ? PAL.amber : PAL.green3;
  rect(ctx, x + 7, y + 6, w - 16, 15, bad ? PAL.red0 : PAL.navy);
  drawText(ctx, 'PROD', x + 7 + (w - 16) / 2, y + 7, { align: 'center', color: signCol, scale: 1 });
  const up = bad ? 'ERR 500' : (99.99 - (1 - hp01) * 9).toFixed(2) + '%';
  drawText(ctx, up, x + 7 + (w - 16) / 2, y + 15, { font: 'tiny', align: 'center', color: bad ? PAL.yellow : PAL.fog });
  // server units
  for (let i = 0; i < 5; i++) {
    const uy = y + 27 + i * 17;
    if (uy > BELT_Y - 26 && uy < BELT_Y + 4) continue; // intake goes here
    rect(ctx, x + 5, uy, w - 12, 14, PAL.ink);
    rect(ctx, x + 6, uy + 1, w - 14, 12, PAL.slate);
    rect(ctx, x + 6, uy + 1, w - 14, 1, PAL.steel);
    rect(ctx, x + 6, uy + 11, w - 14, 2, PAL.night);
    for (let k = 0; k < 6; k++) {
      const r = hash(f * 31 + i * 17 + k * 5);
      let c = PAL.night;
      if (bad) c = r < 0.6 ? PAL.red2 : PAL.night;
      else if (warn) c = r < 0.5 ? PAL.amber : r < 0.7 ? PAL.green3 : PAL.night;
      else c = r < 0.65 ? PAL.green3 : r < 0.75 ? PAL.cyan : PAL.night;
      rect(ctx, x + 9 + k * 4, uy + 4, 2, 2, c);
    }
    for (let k = 0; k < 6; k++) rect(ctx, x + 36 + k * 4, uy + 3, 2, 7, PAL.night);
    rect(ctx, x + 9, uy + 8, 20, 1, PAL.night);
  }
  // intake
  const iy = BELT_Y - 22;
  rect(ctx, x - 5, iy - 2, 36, 30, PAL.ink);
  rect(ctx, x - 4, iy - 1, 34, 28, PAL.slate);
  rect(ctx, x - 4, iy - 1, 34, 1, PAL.fog);
  rect(ctx, x - 4, iy + 2, 26, 21, PAL.ink);
  rect(ctx, x - 4, iy + 3, 25, 19, PAL.navy);
  const glow = flash > 0 ? PAL.green3 : flash < 0 ? PAL.red2 : (bad ? PAL.red1 : PAL.blue0);
  ctx.fillStyle = glow; ctx.globalAlpha = 0.35 + Math.abs(flash) * 0.6;
  ctx.fillRect(x - 4, iy + 3, 25, 19);
  ctx.globalAlpha = 1;
  for (let i = 0; i < 3; i++) rect(ctx, x - 4 + ((f + i * 8) % 24), iy + 6 + i * 6, 3, 1, mix(glow, PAL.white, 0.5));
  rect(ctx, x + 24, iy + 4, 4, 4, flash > 0 ? PAL.lime : flash < 0 ? PAL.red2 : PAL.green2);
  rect(ctx, x + 24, iy + 11, 4, 4, bad ? PAL.red2 : PAL.night);
  // base
  rect(ctx, x, y + h - 6, w, 6, PAL.navy);
  for (let k = 0; k < 8; k++) rect(ctx, x + 6 + k * 8, y + h - 4, 4, 1, PAL.slate);
  void frame;
}
