// Boot, main loop, scaling and input.
import { W, H, makeCanvas, clamp } from './gfx.js';
import { createSim } from './sim.js';
import { createOffice } from './office.js';
import { createRenderer } from './render.js';
import { audio } from './audio.js';
import { MODS } from './data.js';

const screen = document.getElementById('game');
const sctx = screen.getContext('2d');
const [buf, ctx] = makeCanvas(W, H);

const office = createOffice(7);
const renderer = createRenderer(office, audio);
let sim = createSim((Math.random() * 1e9) | 0);

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

const ui = {
  mode: 'title', sel: null, selAge: 0, hover: null, drag: null, px: -1, py: -1, touch: false,
  best: Number(store.get('bk_best', 0)) || 0, newBest: false, muted: audio.muted,
};

// ---------------------------------------------------------------- scaling
let K = 1;
function resize() {
  const vw = window.innerWidth, vh = window.innerHeight;
  const scale = Math.min(vw / W, vh / H);
  const dpr = window.devicePixelRatio || 1;
  K = clamp(Math.ceil(scale * dpr - 0.01), 1, 8);
  screen.width = W * K; screen.height = H * K;
  screen.style.width = Math.floor(W * scale) + 'px';
  screen.style.height = Math.floor(H * scale) + 'px';
  sctx.imageSmoothingEnabled = false;
}
window.addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- game flow
function startGame() {
  sim = createSim((Math.random() * 1e9) | 0);
  renderer.reset();
  ui.mode = 'game'; ui.sel = null; ui.drag = null; ui.newBest = false;
  audio.music('play');
  audio.setIntensity(0); audio.setDanger(false);
  audio.sfx('sprint');
}

function setPause(on) {
  if (ui.mode === 'title' || sim.S.phase === 'over') return;
  ui.mode = on ? 'pause' : 'game';
  if (on) audio.suspend(); else audio.resume();
}

function toggleMute() {
  audio.setMuted(!audio.muted);
  ui.muted = audio.muted;
}

function select(sel) { ui.sel = sel; ui.selAge = 0; if (sel) audio.sfx('select'); }

function cardAction(type) {
  const S = sim.S;
  if (!S.unlocked.has(type)) { audio.sfx('deny'); return false; }
  if (type === 'docs') { sim.cmd.docs(); return false; }
  if (type === 'remove' && ui.sel && ui.sel.kind === 'mod') { sim.cmd.remove(ui.sel.slot); ui.sel = null; return false; }
  select({ kind: 'card', type });
  return true;
}

function slotClick(i) {
  const S = sim.S, cmd = sim.cmd, sel = ui.sel;
  const m = S.slots[i].mod;
  if (i >= S.slotsOpen) { audio.sfx('deny'); return; }
  if (m) {
    if (m.fault) { cmd.fix(i); return; }
    if (sel && sel.kind === 'card' && sel.type === 'remove') { cmd.remove(i); return; }
    if (sel && sel.kind === 'mod') {
      if (sel.slot !== i) cmd.swap(sel.slot, i);
      ui.sel = null;
      return;
    }
    select({ kind: 'mod', slot: i });
    return;
  }
  if (sel && sel.kind === 'card' && MODS[sel.type]) cmd.install(i, sel.type);
  else if (sel && sel.kind === 'mod') { cmd.swap(sel.slot, i); ui.sel = null; }
  else cmd.move(96 + i * 60);
}

// ---------------------------------------------------------------- pointer
function toGame(e) {
  const r = screen.getBoundingClientRect();
  return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
}

function onMove(e) {
  const [x, y] = toGame(e);
  ui.px = x; ui.py = y;
  ui.hover = renderer.hit(x, y);
  if (ui.drag && !ui.drag.moved && Math.hypot(x - ui.drag.x, y - ui.drag.y) > 6) ui.drag.moved = true;
  screen.style.cursor = ui.hover && ui.hover.kind !== 'hint' && ui.hover.kind !== 'start' ? 'pointer' : 'default';
}

function onDown(e) {
  e.preventDefault();
  audio.init();
  ui.touch = e.pointerType === 'touch';
  onMove(e);
  const r = ui.hover;
  const S = sim.S;
  if (e.button === 2) { onRight(r); return; }
  if (r && r.kind === 'mute') { toggleMute(); return; }
  if (ui.mode === 'title') { startGame(); return; }
  if (ui.mode === 'pause') {
    if (r && r.kind === 'resume') setPause(false);
    else if (r && r.kind === 'restart') { audio.resume(); startGame(); }
    return;
  }
  if (r && r.kind === 'pause') { setPause(true); return; }
  if (S.phase === 'intro') { if (r && r.kind === 'ack') { audio.sfx('click'); sim.cmd.ack(); } return; }
  if (S.phase === 'perk') { if (r && r.kind === 'perk') sim.cmd.perk(r.i); return; }
  if (S.phase === 'over') { if (r && r.kind === 'restart') startGame(); return; }
  if (S.meeting && S.meeting.phase === 'in') { sim.cmd.nod(); return; }
  if (!r) {
    if (y0(e) > 246 && y0(e) < 300) sim.cmd.move(ui.px);
    return;
  }
  if (r.kind === 'card') {
    const was = ui.sel && ui.sel.kind === 'card' && ui.sel.type === r.type;
    if (cardAction(r.type) && MODS[r.type]) ui.drag = { item: { kind: 'card', type: r.type }, x: ui.px, y: ui.py, moved: false, was };
    else if (was) ui.sel = null;
  } else if (r.kind === 'npc') sim.cmd.shoo(r.id);
  else if (r.kind === 'packet') sim.cmd.hotfix(r.id);
  else if (r.kind === 'slot') {
    slotClick(r.slot);
    if (ui.sel && ui.sel.kind === 'mod' && ui.sel.slot === r.slot) ui.drag = { item: { kind: 'mod', slot: r.slot }, x: ui.px, y: ui.py, moved: false };
  }
}
const y0 = (e) => toGame(e)[1];

function onUp(e) {
  onMove(e);
  const d = ui.drag;
  ui.drag = null;
  if (!d) return;
  if (!d.moved) { if (d.was) ui.sel = null; return; }
  const r = ui.hover;
  if (sim.S.phase !== 'play') return;
  if (d.item.kind === 'card') {
    if (r && r.kind === 'slot') sim.cmd.install(r.slot, d.item.type);
    ui.sel = null;
  } else {
    if (r && r.kind === 'slot') sim.cmd.swap(d.item.slot, r.slot);
    else if (ui.py >= 300) sim.cmd.remove(d.item.slot);
    ui.sel = null;
  }
  if (ui.touch) ui.hover = null;
}

function onRight(r) {
  if (ui.mode !== 'game' || sim.S.phase !== 'play') return;
  if (r && r.kind === 'slot' && sim.S.slots[r.slot].mod) sim.cmd.remove(r.slot);
  else { ui.sel = null; sim.cmd.cancel(); }
}

screen.addEventListener('pointerdown', onDown);
window.addEventListener('pointermove', onMove);
window.addEventListener('pointerup', onUp);
window.addEventListener('pointercancel', () => { ui.drag = null; });
screen.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------------------------------------------------------------- keyboard
window.addEventListener('keydown', (e) => {
  if (e.repeat && e.code !== 'Space') return;
  const S = sim.S;
  const code = e.code;
  if (code === 'KeyM') { toggleMute(); return; }
  if (code === 'Space' || code === 'Enter') {
    e.preventDefault();
    audio.init();
    if (ui.mode === 'title') startGame();
    else if (ui.mode === 'pause') setPause(false);
    else if (S.phase === 'intro') { audio.sfx('click'); sim.cmd.ack(); }
    else if (S.phase === 'over') { if (!e.repeat) startGame(); }
    else if (S.meeting && S.meeting.phase === 'in') { if (!e.repeat) sim.cmd.nod(); }
    return;
  }
  if (ui.mode === 'title') return;
  if (code === 'KeyP') { setPause(ui.mode !== 'pause'); return; }
  if (code === 'Escape') {
    if (ui.mode === 'pause') setPause(false);
    else if (ui.sel) ui.sel = null;
    else setPause(true);
    return;
  }
  if (ui.mode !== 'game') return;
  const digit = /^(Digit|Numpad)([1-9])$/.exec(code);
  if (digit) {
    const n = Number(digit[2]) - 1;
    if (S.phase === 'perk') { if (S.perkChoices[n]) sim.cmd.perk(n); return; }
    if (S.phase === 'play' && renderer.CARDS[n]) {
      const type = renderer.CARDS[n];
      if (ui.sel && ui.sel.kind === 'card' && ui.sel.type === type) ui.sel = null; else cardAction(type);
    }
    return;
  }
  if ((code === 'Delete' || code === 'Backspace' || code === 'KeyX') && S.phase === 'play') {
    if (ui.sel && ui.sel.kind === 'mod') { sim.cmd.remove(ui.sel.slot); ui.sel = null; } else cardAction('remove');
  }
  if (code === 'KeyD' && S.phase === 'play') cardAction('docs');
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && ui.mode === 'game' && sim.S.phase === 'play') setPause(true);
});

// ---------------------------------------------------------------- loop
let last = performance.now();
let acc = 0, time = 0, wasOver = false;
const STEP = 1 / 60;

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const S = sim.S;
  if (ui.mode !== 'pause') {
    time += dt;
    ui.selAge += dt;
    if (ui.mode === 'game') {
      acc += dt;
      while (acc >= STEP) { if (!ui.freeze) sim.update(STEP); acc -= STEP; }
      renderer.handleFx(sim);
      audio.setIntensity(clamp((S.sprint - 1) / 9, 0, 1));
      audio.setDanger(S.hp < 35 && S.phase === 'play');
      if (ui.sel && ui.sel.kind === 'mod' && !S.slots[ui.sel.slot].mod) ui.sel = null;
      if (S.phase === 'over' && !wasOver) {
        const score = Math.round(S.score);
        ui.newBest = score > ui.best;
        if (ui.newBest) { ui.best = score; store.set('bk_best', String(score)); }
        ui.sel = null; ui.drag = null;
      }
      wasOver = S.phase === 'over';
    } else {
      S.fx.length = 0;
    }
  }
  renderer.draw(ctx, sim, ui, time, ui.mode === 'pause' ? 0 : dt);
  if (ui.px >= 0 && !ui.touch) ui.hover = renderer.hit(ui.px, ui.py);
  sctx.drawImage(buf, 0, 0, W * K, H * K);
  requestAnimationFrame(frame);
}

audio.music('title');
requestAnimationFrame(frame);

// handy for poking at the game from the console
window.bk = { get sim() { return sim; }, ui, startGame, audio };
