// Draws the game: scene, effects, HUD, inventory and all the modal cards.
// Also turns sim events into particles, speech bubbles and sounds.
import { PAL, W, H, makeCanvas, rect, px, frame, line, disc, mix, clamp } from './gfx.js';
import { drawText, textWidth, wrapText, drawTextBlock } from './font.js';
import { MODS, MOD_ORDER, TOOLS, INTROS, PERKS, RANKS, POSTMORTEMS, SLOT_COUNT, slotX, BELT_Y, FLOOR_Y, PROD_X, SPAWN_X } from './data.js';
import {
  LOOKS, drawPerson, drawMachine, drawMachineBack, drawMachineAt, drawPacket, drawBug, drawHallu,
  drawConveyor, drawSlotMarker, drawChute, drawProd, MACHINE_TOP, MOD_COLOR, PROD_RECT, PH,
} from './sprites.js';

const CARDS = [...MOD_ORDER, 'docs', 'remove'];
const CARD_W = 58, CARD_H = 52, CARD_Y = 304;
const cardX = (i) => 6 + i * 62;
const MEETING_ROOM = { x: 50, y: 98 };

export function rankFor(score) {
  let r = RANKS[0][1];
  for (const [min, name] of RANKS) if (score >= min) r = name;
  return r;
}

export function createRenderer(office, audio) {
  const particles = [];
  const floaters = [];
  const bubbles = [];
  const toasts = [];
  let regions = [];
  let shake = 0, redFlash = 0, prodFlash = 0, chutePulse = 0, beltOff = 0;
  let banner = null, cheer = 0, lastStep = 0, hpShown = 100, scoreShown = 0, overT = 0, pm = 0;
  const [tmp, tctx] = makeCanvas(80, 80);

  const R = (x, y, w, h, kind, data) => { regions.push(Object.assign({ x, y, w, h, kind }, data)); };

  function spark(x, y, n, colors, o = {}) {
    for (let i = 0; i < n; i++) {
      const a = (o.dir ?? -Math.PI / 2) + (Math.random() - 0.5) * (o.spread ?? Math.PI * 2);
      const v = (o.speed ?? 60) * (0.4 + Math.random() * 0.8);
      particles.push({
        x: x + (Math.random() - 0.5) * (o.jx ?? 4), y: y + (Math.random() - 0.5) * (o.jy ?? 4),
        vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: o.g ?? 160, life: (o.life ?? 0.5) * (0.6 + Math.random() * 0.6), age: 0,
        c: colors[(Math.random() * colors.length) | 0], s: o.size ?? 1, smoke: !!o.smoke,
      });
    }
    if (particles.length > 700) particles.splice(0, particles.length - 700);
  }
  const floatText = (text, x, y, color, big) => floaters.push({ text, x, y, color, age: 0, life: 1.1, big });
  const toast = (text, color = PAL.white) => { toasts.push({ text, color, age: 0 }); if (toasts.length > 3) toasts.shift(); };
  function bubble(key, text, pos) {
    const i = bubbles.findIndex((b) => b.key === key);
    if (i >= 0) bubbles.splice(i, 1);
    bubbles.push({ key, text, pos, age: 0, life: 1.4 + text.length * 0.04 });
  }

  // ------------------------------------------------------------ events
  function handleFx(sim) {
    const S = sim.S;
    for (const e of S.fx) {
      const sx = e.slot !== undefined ? slotX(e.slot) : e.x;
      switch (e.type) {
        case 'place': audio.sfx('place'); spark(sx, BELT_Y - 10, 14, [PAL.white, MOD_COLOR[e.mod], PAL.yellow], { speed: 80 }); spark(sx, BELT_Y + 12, 8, [PAL.fog, PAL.mist], { smoke: true, g: -20, speed: 25, life: 0.7 }); break;
        case 'remove': audio.sfx(e.forced ? 'budget' : 'remove'); spark(sx, BELT_Y - 20, 16, [PAL.fog, PAL.mist, PAL.steel], { smoke: true, g: -30, speed: 35, life: 0.8, jx: 30, jy: 30 }); break;
        case 'swap': audio.sfx('swap'); for (const s of [e.a, e.b]) spark(slotX(s), BELT_Y - 20, 10, [PAL.white, PAL.cyan], { speed: 70 }); break;
        case 'work': spark(sx, BELT_Y - 6, 3, [PAL.cyan, PAL.white], { speed: 40, life: 0.3 }); break;
        case 'bug': audio.sfx('bug'); spark(sx, BELT_Y - 14, 8, [PAL.red2, PAL.rose, PAL.red1], { speed: 55 }); break;
        case 'hallu': audio.sfx('hallu'); spark(sx, BELT_Y - 14, 8, [PAL.violet2, PAL.pink, PAL.cyan], { speed: 55, g: 0 }); break;
        case 'zap': {
          audio.sfx(e.killed ? 'caught' : 'zap');
          const cols = [PAL.white, MOD_COLOR[e.mod], e.kind === 'bug' ? PAL.red2 : PAL.violet2];
          spark(sx, BELT_Y - 14, e.killed ? 18 : 7, cols, { speed: e.killed ? 90 : 50 });
          floatText('-' + e.dmg, sx, BELT_Y - 34, MOD_COLOR[e.mod]);
          if (e.killed) floatText('✓', sx + 10, BELT_Y - 28, PAL.green3);
          break;
        }
        case 'miss': floatText('?', sx, BELT_Y - 30, PAL.fog); break;
        case 'deliver':
          if (e.val > 0) {
            audio.sfx('deliver', { pitch: 0.9 + e.val * 0.12 });
            prodFlash = 1;
            floatText('+' + Math.round(e.pts), PROD_X + 14, BELT_Y - 30, e.val >= 3 ? PAL.yellow : PAL.white);
            spark(PROD_X + 6, BELT_Y - 8, 5, [PAL.green3, PAL.lime, PAL.white], { speed: 40, life: 0.35 });
            if (e.combo) { audio.sfx('combo'); floatText('СТРИК ×' + e.combo.toFixed(1), PROD_X - 20, BELT_Y - 50, PAL.amber, true); }
          }
          break;
        case 'raw': prodFlash = -0.4; floatText('пусто', PROD_X + 10, BELT_Y - 30, PAL.fog); break;
        case 'leak':
          audio.sfx('damage'); prodFlash = -1;
          spark(PROD_X + 14, BELT_Y - 12, 34, [PAL.red2, PAL.orange, PAL.yellow, PAL.ink], { speed: 130, life: 0.8 });
          spark(PROD_X + 20, BELT_Y - 30, 12, [PAL.slate, PAL.steel, PAL.ink], { smoke: true, g: -40, speed: 30, life: 1.2 });
          floatText('-' + e.dmg, PROD_X + 16, BELT_Y - 40, PAL.red2, true);
          break;
        case 'damage': shake = Math.min(1, 0.4 + e.dmg / 20); redFlash = 1; break;
        case 'rogue': audio.sfx('rogue'); spark(sx, MACHINE_TOP, 20, [PAL.red2, PAL.yellow, PAL.white], { speed: 100 }); break;
        case 'flaky': audio.sfx('alarm'); spark(sx, MACHINE_TOP + 10, 14, [PAL.yellow, PAL.fog], { speed: 70 }); break;
        case 'fix': audio.sfx('fix'); spark(sx, MACHINE_TOP + 16, 18, [PAL.green3, PAL.lime, PAL.white], { speed: 70, g: -30 }); floatText('ПОЧИНИЛ', sx, MACHINE_TOP - 4, PAL.green3); break;
        case 'hotfix':
          audio.sfx('hotfix'); shake = Math.max(shake, 0.25);
          spark(e.x, BELT_Y - 14, 22, e.kind === 'bug' ? [PAL.red2, PAL.rose, PAL.lime] : [PAL.violet2, PAL.pink, PAL.cyan], { speed: 120 });
          floatText('ХОТФИКС +' + Math.round(e.pts), e.x, BELT_Y - 36, PAL.yellow);
          break;
        case 'junior': audio.sfx('junior'); toast('Идёт джун Виталик!', PAL.lime); break;
        case 'mischief':
          audio.sfx('mischief');
          if (e.kind === 'swap') { for (const s of [e.a, e.b]) spark(slotX(s), BELT_Y - 20, 12, [PAL.lime, PAL.yellow], { speed: 70 }); toast('Виталик переставил модули', PAL.amber); }
          else if (e.kind === 'disable') toast('Виталик отключил проверку', PAL.amber);
          else toast('Виталик запушил мимо ревью', PAL.amber);
          break;
        case 'shoo': audio.sfx('shoo'); spark(e.x, FLOOR_Y - PH, 8, [PAL.white, PAL.yellow], { speed: 50 }); break;
        case 'docs': audio.sfx('docs'); spark(e.x, FLOOR_Y - PH + 6, 16, [PAL.white, PAL.mist, PAL.cyan], { speed: 70, g: 60 }); floatText('ДОКИ ГОТОВЫ', e.x, FLOOR_Y - PH - 9, PAL.cyan); break;
        case 'docsUsed': spark(e.x, FLOOR_Y - PH, 8, [PAL.cyan, PAL.white], { speed: 40, g: -20 }); break;
        case 'docsExpired': audio.sfx('deny'); toast('Доки устарели', PAL.fog); break;
        case 'boss': audio.sfx('boss'); break;
        case 'punish': toast('Босс выдернул модули сам', PAL.red2); break;
        case 'cutEnd': toast('Лимиты вернулись', PAL.green3); break;
        case 'meetingWarn': audio.sfx('meetingStart'); break;
        case 'meetingStart': audio.music('meeting'); break;
        case 'meetingEnd': audio.sfx('meetingEnd'); audio.music('play'); break;
        case 'nod': audio.sfx('nod'); break;
        case 'wave': audio.sfx('alarm'); toast('Слили легаси-ветку: едут баги!', PAL.red2); break;
        case 'sprint':
          banner = { text: 'СПРИНТ ' + e.n, age: 0 };
          if (e.n > 1) audio.sfx('sprint');
          for (const f of e.fresh) toast('Открыто: ' + (MODS[f] ? MODS[f].name : TOOLS[f].name), PAL.yellow);
          break;
        case 'retro': audio.sfx('sprint'); break;
        case 'perk': audio.sfx('perk'); cheer = 1.2; break;
        case 'over': audio.sfx('gameOver'); audio.music('over'); overT = 0; pm = (Math.random() * POSTMORTEMS.length) | 0; break;
        case 'deny': audio.sfx('deny'); if (e.reason) toast(e.reason, PAL.rose); break;
        case 'say': {
          if (e.who === 'kost') bubble('kost', e.text, { who: 'kost' });
          else if (e.who === 'npc') bubble('npc' + e.id, e.text, { who: 'npc', id: e.id });
          else if (e.who === 'slot') bubble('slot' + e.slot, e.text, { who: 'slot', slot: e.slot });
          else if (e.who === 'meeting') bubble('meet', e.text, { who: 'room', dx: (Math.random() * 60 - 20) | 0 });
          else if (e.who === 'kostMeeting') bubble('kmeet', e.text, { who: 'room', dx: 82, dy: 20 });
          break;
        }
      }
    }
    S.fx.length = 0;
  }

  // ------------------------------------------------------------ widgets
  function panel(ctx, x, y, w, h, o = {}) {
    const bg = o.bg || PAL.navy;
    rect(ctx, x + 1, y, w - 2, h, PAL.ink); rect(ctx, x, y + 1, w, h - 2, PAL.ink);
    rect(ctx, x + 1, y + 1, w - 2, h - 2, o.border || PAL.steel);
    rect(ctx, x + 2, y + 2, w - 4, h - 4, bg);
    rect(ctx, x + 2, y + 2, w - 4, 1, mix(bg, PAL.white, 0.14));
    rect(ctx, x + 2, y + h - 4, w - 4, 2, mix(bg, PAL.ink, 0.45));
  }

  function button(ctx, x, y, w, h, label, hot, kind, data, color = PAL.green2) {
    const c = hot ? mix(color, PAL.white, 0.25) : color;
    rect(ctx, x + 1, y, w - 2, h, PAL.ink); rect(ctx, x, y + 1, w, h - 2, PAL.ink);
    rect(ctx, x + 1, y + 1, w - 2, h - 2, c);
    rect(ctx, x + 1, y + 1, w - 2, 1, mix(c, PAL.white, 0.4));
    rect(ctx, x + 1, y + h - 4, w - 2, 3, mix(c, PAL.ink, 0.4));
    drawText(ctx, label, x + w / 2, y + Math.floor((h - 9) / 2), { align: 'center', color: PAL.white, shadow: PAL.ink });
    R(x, y, w, h, kind, data);
  }

  function meter(ctx, x, y, n, cap, baseCap, color, over) {
    // one 3px segment per unit
    const total = Math.max(baseCap, n);
    for (let i = 0; i < total; i++) {
      const sx = x + i * 4;
      let c = PAL.night;
      if (i < n) c = i >= cap ? PAL.red2 : color;
      else if (i >= cap) c = PAL.red0;
      rect(ctx, sx, y, 3, 6, c);
      if (i < n && i < cap) rect(ctx, sx, y, 3, 1, mix(color, PAL.white, 0.5));
      if (i >= cap && i < baseCap) { px(ctx, sx, y + 5, PAL.ink); px(ctx, sx + 1, y + 3, PAL.ink); px(ctx, sx + 2, y + 1, PAL.ink); }
    }
    if (over) frame(ctx, x - 2, y - 2, total * 4 + 3, 10, PAL.red2);
    return total * 4;
  }

  function drawBubble(ctx, text, x, y, color = PAL.white) {
    const lines = wrapText(text, 120, {});
    let w = 0;
    for (const l of lines) w = Math.max(w, textWidth(l, {}));
    const bw = w + 10, bh = lines.length * 11 + 6;
    let bx = Math.round(clamp(x - bw / 2, 3, W - bw - 3));
    const by = Math.round(Math.max(24, y - bh - 6));
    rect(ctx, bx + 1, by - 1, bw - 2, bh + 2, PAL.ink); rect(ctx, bx - 1, by + 1, bw + 2, bh - 2, PAL.ink); rect(ctx, bx, by, bw, bh, PAL.ink);
    rect(ctx, bx + 1, by, bw - 2, bh, color); rect(ctx, bx, by + 1, bw, bh - 2, color);
    const tx = Math.round(clamp(x, bx + 6, bx + bw - 6));
    rect(ctx, tx - 3, by + bh, 7, 1, PAL.ink); rect(ctx, tx - 2, by + bh, 5, 1, color);
    rect(ctx, tx - 2, by + bh + 1, 5, 1, PAL.ink); rect(ctx, tx - 1, by + bh + 1, 3, 1, color);
    rect(ctx, tx - 1, by + bh + 2, 3, 1, PAL.ink); px(ctx, tx, by + bh + 2, color);
    px(ctx, tx, by + bh + 3, PAL.ink);
    lines.forEach((l, i) => drawText(ctx, l, bx + 5, by + 4 + i * 11, { color: PAL.ink }));
  }

  function scaled(ctx, x, y, w, h, s, fn) {
    tctx.clearRect(0, 0, 80, 80);
    fn(tctx);
    ctx.drawImage(tmp, 0, 0, w, h, Math.round(x), Math.round(y), w * s, h * s);
  }

  function drawIcon(ctx, key, x, y, t) {
    // 96x110 area
    panel(ctx, x, y, 96, 110, { bg: PAL.night, border: PAL.slate });
    const cx = x + 48;
    if (key === 'agent' || key === 'rogue' || key === 'flaky') {
      const type = key === 'flaky' ? 'unit' : 'agent';
      rect(ctx, x + 10, y + 86, 76, 5, PAL.slate); rect(ctx, x + 10, y + 86, 76, 1, PAL.steel);
      drawMachineAt(ctx, cx - 26, y + 22, type, t, key !== 'agent', 72);
    } else if (key === 'bug') {
      scaled(ctx, cx - 39, y + 12, 26, 28, 3, (g) => { g.save(); g.translate(13 - 13, 26 - BELT_Y); drawPacket(g, { x: 13, val: 1, bad: 'bug', size: 2, id: 0 }, t); g.restore(); });
    } else if (key === 'junior' || key === 'boss') {
      scaled(ctx, cx - 34, y + 4, 36, 52, 2, (g) => drawPerson(g, 15, 49, LOOKS[key], { dir: 1, anim: 'talk', t }));
    } else if (key === 'meeting') {
      // calendar
      rect(ctx, cx - 31, y + 19, 62, 68, PAL.ink); rect(ctx, cx - 30, y + 20, 60, 66, PAL.white);
      rect(ctx, cx - 30, y + 20, 60, 16, PAL.red2); rect(ctx, cx - 30, y + 34, 60, 2, PAL.red1);
      for (const hx of [-18, 16]) { rect(ctx, cx + hx, y + 14, 4, 12, PAL.ink); rect(ctx, cx + hx + 1, y + 15, 2, 10, PAL.fog); }
      for (let i = 0; i < 20; i++) {
        const gx = cx - 26 + (i % 5) * 11, gy = y + 41 + Math.floor(i / 5) * 11;
        const busy = (i * 7 + 3) % 5 !== 0;
        rect(ctx, gx, gy, 9, 9, busy ? (Math.floor(t * 3 + i) % 9 === 0 ? PAL.amber : PAL.violet2) : PAL.mist);
      }
      drawText(ctx, 'ПН', cx, y + 24, { align: 'center', color: PAL.white });
    }
  }

  // ------------------------------------------------------------ scene
  function personPos(S, pos) {
    if (pos.who === 'kost') return S.k.x > -10 ? [S.k.x, FLOOR_Y - PH - 2] : null;
    if (pos.who === 'npc') { const n = S.npcs.find((q) => q.id === pos.id); return n ? [n.x, FLOOR_Y - PH - 2] : null; }
    if (pos.who === 'slot') return [slotX(pos.slot), MACHINE_TOP - 2];
    if (pos.who === 'room') return [MEETING_ROOM.x + (pos.dx || 0), MEETING_ROOM.y + (pos.dy || 0)];
    return null;
  }

  function drawScene(ctx, sim, ui, t, dt) {
    const S = sim.S;
    const playing = S.phase === 'play' && ui.mode === 'game';
    const hp01 = S.hp / S.maxHp;
    const env = {
      dayT: (((S.sprint - 1) + Math.min(1, S.sprintT / S.sprintLen)) / 4 + 0.06) % 1,
      clock: Math.min(1, S.sprintT / S.sprintLen),
      meeting: !!S.meeting && S.meeting.phase === 'in',
      nod: S.meeting ? S.meeting.nod : 0,
      danger: ui.mode === 'title' ? 0 : clamp((0.45 - hp01) / 0.45, 0, 1),
      stress: clamp((S.sprint - 1) / 10, 0, 1),
    };
    if (playing) beltOff += sim.beltSpeed() * dt;
    office.draw(ctx, t, env);

    ctx.save();
    if (shake > 0) ctx.translate(Math.round((Math.random() - 0.5) * shake * 7), Math.round((Math.random() - 0.5) * shake * 5));

    drawConveyor(ctx, t, beltOff);
    for (let i = 0; i < SLOT_COUNT; i++) if (S.slots[i].mod) drawMachineBack(ctx, slotX(i));
    for (const p of S.packets) {
      if (p.x < SPAWN_X + 14) { ctx.save(); ctx.beginPath(); ctx.rect(SPAWN_X + 6, 0, W, H); ctx.clip(); drawPacket(ctx, p, t); ctx.restore(); if (p.x < SPAWN_X + 4) chutePulse = 1; }
      else drawPacket(ctx, p, t);
    }
    drawChute(ctx, t, chutePulse);

    // what the pointer would do on a slot
    const hov = ui.hover && ui.hover.kind === 'slot' ? ui.hover.slot : -1;
    const held = ui.drag && ui.drag.moved ? ui.drag.item : ui.sel;
    const k = S.k;
    const queued = k.cur ? [k.cur, ...k.queue] : k.queue;

    for (let i = 0; i < SLOT_COUNT; i++) {
      const cx = slotX(i);
      const m = S.slots[i].mod;
      if (i >= S.slotsOpen) { drawSlotMarker(ctx, cx, 'locked', t); continue; }
      if (m) {
        drawMachine(ctx, cx, m, t);
        if (m.fault) {
          const by = MACHINE_TOP - 22 + Math.round(Math.sin(t * 8) * 2);
          rect(ctx, cx - 7, by - 1, 15, 15, PAL.ink);
          rect(ctx, cx - 6, by, 13, 13, Math.floor(t * 6) % 2 ? PAL.red2 : PAL.amber);
          drawText(ctx, '!', cx + 1, by + 3, { align: 'center', color: PAL.white, shadow: PAL.ink });
          if (Math.random() < 0.25) spark(cx + (Math.random() - 0.5) * 40, MACHINE_TOP + 8, 1, m.type === 'agent' ? [PAL.red2, PAL.yellow] : [PAL.fog, PAL.slate], { speed: 40, smoke: m.type !== 'agent', g: m.type === 'agent' ? 160 : -30 });
        }
        if (ui.sel && ui.sel.kind === 'mod' && ui.sel.slot === i) {
          frame(ctx, cx - 27, MACHINE_TOP + 3, 54, 68, Math.floor(t * 6) % 2 ? PAL.white : PAL.yellow);
        }
        if (hov === i && playing) {
          const bad = held && held.kind === 'card' && held.type === 'remove';
          drawSlotMarker(ctx, cx, bad ? 'bad' : 'hover', t);
        }
      } else {
        const ins = queued.find((q) => q.type === 'install' && q.slot === i);
        if (ins) drawMachine(ctx, cx, { type: ins.mod, hit: -9, born: -9 }, t, 0.4);
        else if (hov === i && playing && held && held.kind === 'card' && MODS[held.type]) {
          const ok = sim.canInstall(i, held.type, true);
          drawMachine(ctx, cx, { type: held.type, hit: -9, born: -9 }, t, ok ? 0.55 : 0.25);
          drawSlotMarker(ctx, cx, ok ? 'hover' : 'bad', t);
        } else drawSlotMarker(ctx, cx, hov === i && playing ? 'hover' : 'empty', t);
      }
      R(cx - 28, MACHINE_TOP - 4, 56, BELT_Y + 22 - MACHINE_TOP, 'slot', { slot: i });
    }

    // bad packets are clickable, on top of slots
    for (const p of S.packets) {
      if (!p.bad) continue;
      R(p.x - 13, BELT_Y - 36, 26, 40, 'packet', { id: p.id });
      if (ui.hover && ui.hover.kind === 'packet' && ui.hover.id === p.id) frame(ctx, p.x - 10, BELT_Y - 30, 21, 32, PAL.yellow);
      if (queued.some((q) => q.type === 'hotfix' && q.id === p.id)) {
        const c = Math.floor(t * 8) % 2 ? PAL.yellow : PAL.white;
        rect(ctx, p.x - 9, BELT_Y - 30, 4, 1, c); rect(ctx, p.x - 9, BELT_Y - 30, 1, 4, c);
        rect(ctx, p.x + 6, BELT_Y - 30, 4, 1, c); rect(ctx, p.x + 9, BELT_Y - 30, 1, 4, c);
      }
    }

    prodFlash *= Math.pow(0.02, dt);
    if (Math.abs(prodFlash) < 0.02) prodFlash = 0;
    drawProd(ctx, t, hp01, prodFlash);
    if (ui.mode !== 'title') {
      if (hp01 < 0.6 && Math.random() < 0.2) spark(PROD_RECT.x + 20 + Math.random() * 40, PROD_RECT.y, 1, [PAL.slate, PAL.steel, PAL.night], { smoke: true, g: -50, speed: 12, life: 1.6, size: 2 });
      if (hp01 < 0.3 && Math.random() < 0.5) spark(PROD_RECT.x + 10 + Math.random() * 50, PROD_RECT.y + 2, 1, [PAL.red2, PAL.orange, PAL.yellow], { g: -120, speed: 20, life: 0.6, size: 2 });
    }

    // queue pins
    queued.forEach((q, i) => {
      if (q.type === 'move') { const c = PAL.fog; rect(ctx, q.x - 3, FLOOR_Y + 3, 7, 1, c); px(ctx, q.x, FLOOR_Y + 2, c); px(ctx, q.x, FLOOR_Y + 4, c); }
      if (q.slot !== undefined && i > 0) {
        const cx = slotX(q.slot);
        disc(ctx, cx, BELT_Y + 30, 4, PAL.ink); disc(ctx, cx, BELT_Y + 30, 3, PAL.amber);
        drawText(ctx, String(i + 1), cx + 1, BELT_Y + 28, { font: 'tiny', align: 'center', color: PAL.ink });
      }
    });

    // people
    for (const n of S.npcs) {
      const look = LOOKS[n.kind];
      let anim = n.moving ? 'run' : 'idle';
      if (n.state === 'fiddle') anim = 'work';
      if (n.state === 'read') anim = 'type';
      if (n.kind === 'boss' && n.state === 'wait') anim = S.cut && sim.overCap() ? 'talk' : 'idle';
      const dir = n.state === 'leave' ? (n.kind === 'boss' ? 1 : -1) : n.dir;
      drawPerson(ctx, n.x, FLOOR_Y, look, { dir, anim, t: t + n.id });
      if (n.kind === 'junior' && n.state !== 'leave') {
        R(n.x - 16, FLOOR_Y - PH - 6, 32, PH + 12, 'npc', { id: n.id });
        if (n.state === 'fiddle') {
          rect(ctx, n.x - 11, FLOOR_Y - PH - 9, 22, 5, PAL.ink);
          rect(ctx, n.x - 10, FLOOR_Y - PH - 8, Math.round(20 * clamp(n.progress || 0, 0, 1)), 3, PAL.red2);
        }
        if (n.state !== 'read') {
          const by = FLOOR_Y - PH - 24 + Math.round(Math.sin(t * 8) * 2);
          rect(ctx, n.x - 5, by - 1, 11, 11, PAL.ink); rect(ctx, n.x - 4, by, 9, 9, PAL.amber);
          drawText(ctx, '!', n.x + 1, by + 1, { align: 'center', color: PAL.ink });
        }
        if (ui.hover && ui.hover.kind === 'npc' && ui.hover.id === n.id) frame(ctx, n.x - 13, FLOOR_Y - PH - 3, 27, PH + 6, PAL.yellow);
      }
      if (n.kind === 'boss' && S.cut && !S.cut.punished && sim.overCap()) {
        const g = clamp(S.cut.grace / S.cut.graceMax, 0, 1);
        rect(ctx, n.x - 15, FLOOR_Y - PH - 9, 30, 6, PAL.ink);
        rect(ctx, n.x - 14, FLOOR_Y - PH - 8, Math.round(28 * g), 4, g < 0.35 && Math.floor(t * 8) % 2 ? PAL.white : PAL.red2);
      }
    }

    if (k.x > -20 && !(S.meeting && S.meeting.phase === 'in')) {
      let anim = k.anim;
      if (cheer > 0) anim = 'cheer';
      else if (anim === 'idle' && ui.mode === 'game' && hp01 < 0.25) anim = 'panic';
      if (S.phase === 'over') anim = 'panic';
      drawPerson(ctx, k.x, FLOOR_Y, LOOKS.kost, { dir: k.dir, anim, t, k: k.workDur ? k.workT / k.workDur : 0 });
      if (k.moving && playing && t - lastStep > 0.16) { lastStep = t; audio.sfx('step'); spark(k.x - k.dir * 4, FLOOR_Y, 1, [PAL.fog], { smoke: true, speed: 10, g: -10, life: 0.3 }); }
      if (anim === 'type' && playing && Math.random() < 0.3) audio.sfx('type');
      if ((anim === 'work' || anim === 'type') && k.workDur > 0.25) {
        rect(ctx, k.x - 11, FLOOR_Y - PH - 9, 22, 5, PAL.ink);
        rect(ctx, k.x - 10, FLOOR_Y - PH - 8, Math.round(20 * clamp(k.workT / k.workDur, 0, 1)), 3, PAL.cyan);
      }
      if (ui.mode === 'game' && hp01 < 0.4 && Math.floor(t * 3) % 2) { rect(ctx, k.x + k.dir * 9, FLOOR_Y - PH + 4, 1, 3, PAL.cyan); }
    }
    cheer = Math.max(0, cheer - dt);

    // particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += dt;
      if (p.age >= p.life) { particles.splice(i, 1); continue; }
      p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (!p.smoke && p.y > FLOOR_Y + 6 && p.vy > 0) { p.vy *= -0.4; p.y = FLOOR_Y + 6; }
      const k2 = p.age / p.life;
      if (p.smoke) {
        ctx.globalAlpha = (1 - k2) * 0.7;
        const s = p.s + 1 + Math.floor(k2 * 3);
        rect(ctx, p.x - s / 2, p.y - s / 2, s, s, p.c);
        ctx.globalAlpha = 1;
      } else if (k2 < 0.75 || Math.floor(p.age * 30) % 2) rect(ctx, p.x, p.y, p.s, p.s, p.c);
    }
    ctx.restore();

    office.drawForeground(ctx, t, env);

    // floating numbers and speech, above the lighting so they stay readable
    for (let i = floaters.length - 1; i >= 0; i--) {
      const fl = floaters[i];
      fl.age += dt;
      if (fl.age >= fl.life) { floaters.splice(i, 1); continue; }
      const k2 = fl.age / fl.life;
      if (k2 > 0.8 && Math.floor(fl.age * 30) % 2) continue;
      drawText(ctx, fl.text, fl.x, fl.y - Math.round((1 - Math.pow(1 - k2, 2)) * 18), { align: 'center', color: fl.color, outline: PAL.ink, scale: 1 });
    }
    for (let i = bubbles.length - 1; i >= 0; i--) {
      const b = bubbles[i];
      b.age += dt;
      const pos = personPos(S, b.pos);
      if (b.age >= b.life || !pos) { bubbles.splice(i, 1); continue; }
      drawBubble(ctx, b.text, pos[0], pos[1] - (b.age < 0.08 ? -2 : 0));
    }

    if (redFlash > 0) {
      ctx.fillStyle = `rgba(228,59,68,${(redFlash * 0.28).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
      redFlash = Math.max(0, redFlash - dt * 2.5);
    }
    shake = Math.max(0, shake - dt * 2.5);
    chutePulse = Math.max(0, chutePulse - dt * 3);
  }

  // ------------------------------------------------------------ HUD
  function drawHud(ctx, sim, ui, t, dt) {
    const S = sim.S;
    rect(ctx, 0, 0, W, 20, PAL.ink);
    rect(ctx, 0, 0, W, 19, PAL.navy);
    rect(ctx, 0, 18, W, 1, PAL.night);

    // stability
    hpShown += (S.hp - hpShown) * Math.min(1, dt * 8);
    const hp01 = clamp(hpShown / S.maxHp, 0, 1);
    const hc = hp01 > 0.6 ? PAL.green3 : hp01 > 0.3 ? PAL.amber : PAL.red2;
    const hx = 5 + (redFlash > 0.5 ? (Math.floor(t * 40) % 2) : 0);
    drawText(ctx, '♥', hx, 6, { color: hp01 < 0.3 && Math.floor(t * 4) % 2 ? PAL.white : PAL.red2 });
    rect(ctx, hx + 9, 5, 82, 9, PAL.ink);
    rect(ctx, hx + 10, 6, 80, 7, PAL.night);
    rect(ctx, hx + 10, 6, Math.round(80 * hp01), 7, hc);
    rect(ctx, hx + 10, 6, Math.round(80 * hp01), 2, mix(hc, PAL.white, 0.45));
    drawText(ctx, 'ПРОД ' + Math.ceil(S.hp), hx + 50, 7, { font: 'tiny', align: 'center', color: PAL.white, outline: PAL.ink });

    // budget and latency
    const cost = sim.sumCost(), lat = sim.sumLat(), cb = sim.capBudget(), cl = sim.capSla();
    let x = 104;
    drawText(ctx, '$', x, 6, { color: PAL.yellow });
    let wd = meter(ctx, x + 8, 7, cost, cb, S.budgetCap, PAL.yellow, cost > cb && Math.floor(t * 6) % 2);
    drawText(ctx, cost + '/' + cb, x + 10 + wd, 7, { font: 'tiny', color: cost > cb ? PAL.red2 : PAL.fog });
    R(x, 0, wd + 34, 20, 'hint', { hint: 'Бюджет: сколько стоят все модули. Потолок ' + cb + '.' });
    x += wd + 38;
    drawText(ctx, '⏱', x, 6, { color: PAL.cyan });
    wd = meter(ctx, x + 9, 7, lat, cl, S.slaCap, PAL.cyan, lat > cl && Math.floor(t * 6) % 2);
    drawText(ctx, lat + '/' + cl, x + 11 + wd, 7, { font: 'tiny', color: lat > cl ? PAL.red2 : PAL.fog });
    R(x, 0, wd + 34, 20, 'hint', { hint: 'Задержка: чем больше, тем медленнее едет конвейер. Потолок ' + cl + '.' });
    x += wd + 40;

    // docs
    if (S.unlocked.has('docs')) {
      const dk = S.docsT / S.docsMax;
      drawText(ctx, 'ДОКИ', x, 7, { font: 'tiny', color: S.docsT > 0 ? PAL.white : (Math.floor(t * 2) % 2 ? PAL.red2 : PAL.fog) });
      rect(ctx, x + 19, 6, 32, 7, PAL.ink);
      rect(ctx, x + 20, 7, 30, 5, PAL.night);
      if (S.docsT > 0) rect(ctx, x + 20, 7, Math.round(30 * dk), 5, dk < 0.25 && Math.floor(t * 6) % 2 ? PAL.white : PAL.blue1);
    }

    // right side: buttons, score, sprint
    const bx = W - 30;
    for (const [i, kind] of [[0, 'pause'], [1, 'mute']]) {
      const x0 = bx + i * 14;
      const hot = ui.hover && ui.hover.kind === kind;
      rect(ctx, x0, 3, 12, 13, PAL.ink); rect(ctx, x0 + 1, 4, 10, 11, hot ? PAL.steel : PAL.slate);
      if (kind === 'pause') { rect(ctx, x0 + 3, 6, 2, 7, PAL.white); rect(ctx, x0 + 7, 6, 2, 7, PAL.white); }
      else {
        rect(ctx, x0 + 2, 8, 2, 3, PAL.white); rect(ctx, x0 + 4, 7, 1, 5, PAL.white); rect(ctx, x0 + 5, 6, 1, 7, PAL.white);
        if (ui.muted) { line(ctx, x0 + 7, 7, x0 + 10, 11, PAL.red2); line(ctx, x0 + 10, 7, x0 + 7, 11, PAL.red2); }
        else { px(ctx, x0 + 7, 8, PAL.white); px(ctx, x0 + 7, 10, PAL.white); rect(ctx, x0 + 9, 7, 1, 5, PAL.white); }
      }
      R(x0, 2, 13, 15, kind);
    }
    scoreShown += (S.score - scoreShown) * Math.min(1, dt * 10);
    const sc = String(Math.round(scoreShown));
    const m = sim.mult();
    let rx = bx - 6;
    if (m > 1) {
      const ms = '×' + m.toFixed(1);
      const mw = textWidth(ms, {});
      rect(ctx, rx - mw - 4, 4, mw + 5, 11, PAL.amber);
      drawText(ctx, ms, rx - mw - 1, 6, { color: PAL.ink });
      rx -= mw + 9;
    }
    drawText(ctx, sc, rx, 6, { align: 'right', color: PAL.white });
    rx -= textWidth(sc, {}) + 5;
    drawText(ctx, 'ОЧКИ', rx, 7, { font: 'tiny', align: 'right', color: PAL.fog });
    rx -= 26;
    // sprint with progress
    const sp = 'СПРИНТ ' + S.sprint;
    const sw = textWidth(sp, { font: 'tiny' });
    drawText(ctx, sp, rx - sw, 4, { font: 'tiny', color: PAL.yellow });
    rect(ctx, rx - sw, 11, sw, 3, PAL.night);
    rect(ctx, rx - sw, 11, Math.round(sw * clamp(S.sprintT / S.sprintLen, 0, 1)), 3, PAL.yellow);
  }

  function drawStatus(ctx, sim, ui, t) {
    const S = sim.S;
    let y = 24;
    const strip = (text, color, k) => {
      const w = Math.max(190, textWidth(text, {}) + 24);
      const x = (W - w) / 2;
      panel(ctx, x, y, w, 19, { bg: mix(color, PAL.ink, 0.72), border: color });
      drawText(ctx, text, W / 2, y + 4, { align: 'center', color: PAL.white, shadow: PAL.ink });
      if (k !== undefined) rect(ctx, x + 3, y + 15, Math.round((w - 6) * clamp(k, 0, 1)), 2, color);
      y += 21;
    };
    if (S.cut) {
      const c = S.cut;
      const over = sim.overCap();
      const what = c.kind === 'budget' ? 'БЮДЖЕТ -' + c.amount : 'SLA -' + c.amount;
      if (over && !c.punished) strip(what + '. Сними лишнее: ' + Math.ceil(c.grace) + ' с', Math.floor(t * 4) % 2 ? PAL.red2 : PAL.orange, c.grace / c.graceMax);
      else strip(what + '. Ещё ' + Math.ceil(c.t) + ' с', PAL.amber, c.t / 20);
    }
    if (S.meeting) {
      const m = S.meeting;
      if (m.phase === 'warn') strip('МИТИНГ ЧЕРЕЗ ' + Math.ceil(m.t) + '…', Math.floor(t * 4) % 2 ? PAL.violet2 : PAL.pink, m.t / 4);
      else if (m.phase === 'in') strip('КОСТЯН НА МИТИНГЕ. Кликай или жми ПРОБЕЛ, чтобы кивать', PAL.violet2, m.t / m.dur);
      else if (m.phase === 'go') strip('КОСТЯН УХОДИТ НА МИТИНГ', PAL.violet2);
    }
    if (S.wave > 0) strip('ЛЕГАСИ: ещё ' + S.wave + ' багов из бэклога', PAL.red2);

    // toasts, left side under the HUD
    let ty = 24;
    for (let i = toasts.length - 1; i >= 0; i--) {
      const to = toasts[i];
      to.age += 1 / 60;
      if (to.age > 3) { toasts.splice(i, 1); continue; }
    }
    for (const to of toasts) {
      const w = textWidth(to.text, {}) + 10;
      const slide = Math.round(Math.min(1, to.age * 8) * (w + 4)) - w;
      if (to.age > 2.6 && Math.floor(to.age * 20) % 2) { ty += 14; continue; }
      rect(ctx, slide, ty, w, 13, PAL.ink); rect(ctx, slide, ty + 1, w - 1, 11, PAL.night); rect(ctx, slide, ty + 1, 2, 11, to.color);
      drawText(ctx, to.text, slide + 5, ty + 3, { color: to.color });
      ty += 14;
    }

    if (banner && S.phase === 'play' && ui.mode === 'game') {
      banner.age += 1 / 60;
      const a = banner.age;
      if (a > 2.2) banner = null;
      else {
        const inK = clamp(a * 4, 0, 1), outK = clamp((a - 1.8) * 4, 0, 1);
        const bx = Math.round(-W * (1 - inK) * (1 - inK) + W * outK * outK);
        rect(ctx, bx, 92, W, 34, 'rgba(20,18,31,0.85)');
        rect(ctx, bx, 92, W, 2, PAL.yellow); rect(ctx, bx, 124, W, 2, PAL.yellow);
        drawText(ctx, banner.text, bx + W / 2, 98, { align: 'center', scale: 3, color: PAL.yellow, shadow: PAL.red1 });
      }
    }
  }

  // first steps: point at what to click
  function drawCoach(ctx, sim, ui, t) {
    const S = sim.S;
    if (S.phase !== 'play' || S.sprint > 1) return;
    const mods = S.slots.filter((s) => s.mod).map((s) => s.mod.type);
    const k = S.k;
    const pending = (k.cur ? [k.cur, ...k.queue] : k.queue).filter((q) => q.type === 'install').map((q) => q.mod);
    const all = mods.concat(pending);
    let want = null, text = '';
    if (!all.includes('agent')) { want = 'agent'; text = 'Поставь агента'; }
    else if (!all.some((m) => m === 'linter' || m === 'unit') && S.t > 6) { want = 'linter'; text = 'Теперь проверку от багов'; }
    if (!want) return;
    const bob = Math.round(Math.sin(t * 7) * 2);
    const arrow = (x, y) => {
      for (let i = 0; i < 5; i++) { rect(ctx, x - i - 1, y - i * 2 - 3 + bob, i * 2 + 3, 3, PAL.ink); }
      rect(ctx, x - 3, y - 20 + bob, 7, 10, PAL.ink);
      for (let i = 0; i < 5; i++) rect(ctx, x - i, y - i * 2 - 2 + bob, i * 2 + 1, 2, PAL.yellow);
      rect(ctx, x - 2, y - 19 + bob, 5, 9, PAL.yellow);
    };
    const picked = ui.sel && ui.sel.kind === 'card' && ui.sel.type === want;
    if (!picked) {
      const x = cardX(CARDS.indexOf(want)) + 29;
      arrow(x, CARD_Y - 4);
      drawText(ctx, text, clamp(x, 60, W - 60), CARD_Y - 38 + bob, { align: 'center', color: PAL.yellow, outline: PAL.ink });
    } else {
      let slot = S.slots.findIndex((s, i) => i < S.slotsOpen && !s.mod && !pending.length);
      if (slot < 0) return;
      if (want !== 'agent') { const lastAgent = S.slots.map((s) => s.mod && s.mod.type).lastIndexOf('agent'); for (let i = lastAgent + 1; i < S.slotsOpen; i++) if (!S.slots[i].mod) { slot = i; break; } }
      arrow(slotX(slot), MACHINE_TOP + 2);
      drawText(ctx, want === 'agent' ? 'Кликни сюда' : 'Сюда, после агента', slotX(slot), MACHINE_TOP - 32 + bob, { align: 'center', color: PAL.yellow, outline: PAL.ink });
    }
  }

  // ------------------------------------------------------------ inventory
  function effectLine(type) {
    const d = MODS[type];
    if (type === 'agent') return 'ценность +1';
    const out = [];
    if (d.bug) out.push('баг -' + d.bug);
    if (d.hallu) out.push('глюк -' + d.hallu);
    return out.join('  ');
  }

  function drawInventory(ctx, sim, ui, t) {
    const S = sim.S;
    rect(ctx, 0, 300, W, 60, PAL.ink);
    rect(ctx, 0, 301, W, 59, PAL.navy);
    rect(ctx, 0, 301, W, 1, PAL.slate);
    const away = !!S.meeting && S.meeting.phase !== 'warn';
    let focus = null;

    CARDS.forEach((id, i) => {
      const x = cardX(i), y = CARD_Y;
      const isMod = !!MODS[id];
      const def = isMod ? MODS[id] : TOOLS[id];
      const open = S.unlocked.has(id);
      const selected = ui.sel && ui.sel.kind === 'card' && ui.sel.type === id;
      const hot = ui.hover && ui.hover.kind === 'card' && ui.hover.type === id;
      let afford = true;
      if (isMod && open) afford = sim.sumCost() + sim.costOf(id) <= sim.capBudget() && sim.sumLat() + sim.latOf(id) <= sim.capSla();
      const lift = selected ? -3 : hot && open ? -1 : 0;
      const bg = !open ? PAL.ink : selected ? PAL.slate : PAL.night;
      panel(ctx, x, y + lift, CARD_W, CARD_H, { bg, border: selected ? PAL.yellow : hot && open ? PAL.mist : PAL.slate });
      if (!open) {
        // padlock
        const cx = x + 29, cy = y + 16;
        rect(ctx, cx - 5, cy - 6, 10, 8, PAL.steel); rect(ctx, cx - 3, cy - 4, 6, 6, bg);
        rect(ctx, cx - 7, cy, 14, 11, PAL.steel); rect(ctx, cx - 7, cy, 14, 2, PAL.fog); rect(ctx, cx - 1, cy + 4, 2, 4, PAL.ink);
        drawText(ctx, 'СПРИНТ ' + def.from, x + 29, y + 36, { font: 'tiny', align: 'center', color: PAL.steel });
      } else {
        if (isMod) {
          drawMachineAt(ctx, x + 3, y + lift + 4, id, t, false, 38);
          const cc = sim.costOf(id), ll = sim.latOf(id);
          const over$ = sim.sumCost() + cc > sim.capBudget(), overL = sim.sumLat() + ll > sim.capSla();
          drawText(ctx, '$' + cc, x + 8, y + lift + 42, { color: over$ ? PAL.red2 : PAL.yellow });
          drawText(ctx, '⏱' + ll, x + 31, y + lift + 42, { color: overL ? PAL.red2 : PAL.cyan });
        } else if (id === 'docs') {
          const cx = x + 29, cy = y + lift + 9;
          const flip = Math.floor(t * 3) % 4;
          rect(ctx, cx - 15, cy - 1, 30, 24, PAL.ink);
          rect(ctx, cx - 14, cy, 28, 22, PAL.blue0); rect(ctx, cx - 14, cy, 28, 2, PAL.blue1);
          rect(ctx, cx - 12, cy + 2, 24, 18, PAL.white); rect(ctx, cx - 1, cy + 2, 2, 18, PAL.mist);
          for (let r = 0; r < 5; r++) { rect(ctx, cx - 10, cy + 4 + r * 3, 7 - (r + flip) % 3, 1, PAL.fog); rect(ctx, cx + 3, cy + 4 + r * 3, 7 - (r * 2 + flip) % 4, 1, PAL.fog); }
          drawText(ctx, 'ДОКИ', x + 29, y + lift + 37, { font: 'tiny', align: 'center', color: PAL.cyan });
          if (S.docsT > 0) { rect(ctx, x + 8, y + lift + 45, 42, 3, PAL.ink); rect(ctx, x + 8, y + lift + 45, Math.round(42 * S.docsT / S.docsMax), 3, PAL.blue1); }
          else if (Math.floor(t * 2) % 2) drawText(ctx, 'НЕТ', x + 29, y + lift + 44, { font: 'tiny', align: 'center', color: PAL.red2 });
        } else {
          const cx = x + 29, cy = y + lift + 20;
          for (let d = -8; d <= 8; d++) { rect(ctx, cx + d - 2, cy + d - 1, 5, 3, PAL.ink); rect(ctx, cx - d - 2, cy + d - 1, 5, 3, PAL.ink); }
          for (let d = -8; d <= 8; d++) { rect(ctx, cx + d - 1, cy + d, 3, 1, PAL.red2); rect(ctx, cx - d - 1, cy + d, 3, 1, PAL.red2); }
          drawText(ctx, 'УБРАТЬ', x + 29, y + lift + 39, { font: 'tiny', align: 'center', color: PAL.rose });
        }
        if (!afford) { ctx.fillStyle = 'rgba(20,18,31,0.5)'; ctx.fillRect(x + 2, y + lift + 2, CARD_W - 4, 37); }
      }
      // hotkey tab
      rect(ctx, x + 2, y + lift + 2, 8, 8, selected ? PAL.yellow : PAL.slate);
      drawText(ctx, String(i + 1), x + 6, y + lift + 4, { font: 'tiny', align: 'center', color: selected ? PAL.ink : PAL.white });
      R(x, y - 3, CARD_W + 4, CARD_H + 6, 'card', { type: id, open });
      if (selected || hot) focus = hot ? id : focus || id;
    });

    // info box
    const ix = 504, iy = 304, iw = 130;
    panel(ctx, ix, iy, iw, CARD_H, { bg: PAL.ink, border: PAL.slate });
    if (focus) {
      const isMod = !!MODS[focus];
      const def = isMod ? MODS[focus] : TOOLS[focus];
      drawText(ctx, def.name, ix + 6, iy + 6, { color: isMod ? MOD_COLOR[focus] : PAL.white });
      if (!S.unlocked.has(focus)) drawText(ctx, 'Откроется в спринте ' + def.from, ix + 6, iy + 20, { font: 'tiny', color: PAL.fog });
      else if (isMod) {
        drawText(ctx, effectLine(focus), ix + 6, iy + 19, { color: PAL.white });
        drawText(ctx, '$' + sim.costOf(focus), ix + 6, iy + 32, { color: PAL.yellow });
        drawText(ctx, '⏱' + sim.latOf(focus), ix + 30, iy + 32, { color: PAL.cyan });
        if (focus === 'agent') drawText(ctx, 'больше агентов:', ix + 54, iy + 30, { font: 'tiny', color: PAL.fog }), drawText(ctx, 'дороже таски', ix + 54, iy + 37, { font: 'tiny', color: PAL.fog });
      } else if (focus === 'docs') {
        drawTextBlock(ctx, S.docsT > 0 ? 'Свежие ещё ' + Math.ceil(S.docsT) + ' с' : 'Джуны ничего не читают', ix + 6, iy + 20, iw - 12, { color: PAL.fog });
      } else drawTextBlock(ctx, 'или правый клик по модулю', ix + 6, iy + 20, iw - 12, { color: PAL.fog });
    } else {
      const tips = ['Клик по багу: хотфикс руками', 'Перетащи модуль, чтобы переставить', 'Агенты слева, проверки справа', 'Клик по сломанному модулю чинит его', 'ESC или P: пауза'];
      drawText(ctx, 'СОВЕТ', ix + 6, iy + 6, { font: 'tiny', color: PAL.yellow });
      drawTextBlock(ctx, tips[Math.floor(t / 6) % tips.length], ix + 6, iy + 15, iw - 12, { color: PAL.fog });
    }

    // long description above the card
    const tipId = ui.hover && ui.hover.kind === 'card' ? ui.hover.type : (ui.sel && ui.sel.kind === 'card' && ui.selAge < 3.5 && ui.touch ? ui.sel.type : null);
    if (tipId && S.unlocked.has(tipId) && S.phase === 'play' && !(ui.drag && ui.drag.moved)) {
      const def = MODS[tipId] || TOOLS[tipId];
      const lines = wrapText(def.desc, 190, {});
      const h = lines.length * 12 + 9;
      const tx = clamp(cardX(CARDS.indexOf(tipId)) - 40, 4, W - 204);
      panel(ctx, tx, 298 - h, 200, h, { bg: PAL.ink, border: PAL.mist });
      lines.forEach((l, i) => drawText(ctx, l, tx + 6, 303 - h + i * 12, { color: PAL.mist }));
    }

    if (away) {
      ctx.fillStyle = 'rgba(20,18,31,0.72)'; ctx.fillRect(0, 302, W, 58);
      drawText(ctx, 'КОСТЯН НА МИТИНГЕ', W / 2, 318, { align: 'center', scale: 2, color: PAL.violet3, shadow: PAL.ink });
      drawText(ctx, ['Угу.', 'Да-да.', 'Согласен.', 'Хороший вопрос.'][Math.floor(t * 1.5) % 4], W / 2, 342, { align: 'center', color: PAL.fog });
    }
  }

  // ------------------------------------------------------------ modals
  function dim(ctx, a = 0.6) { ctx.fillStyle = `rgba(20,18,31,${a})`; ctx.fillRect(0, 0, W, H); }
  const isHot = (ui, kind, i) => ui.hover && ui.hover.kind === kind && (i === undefined || ui.hover.i === i);

  function drawIntro(ctx, sim, ui, t) {
    const key = sim.S.introQueue[0];
    const d = INTROS[key];
    dim(ctx);
    const w = 430, h = 232, x = (W - w) / 2, y = (H - h) / 2 + 2;
    panel(ctx, x, y, w, h, { border: PAL.yellow });
    rect(ctx, x + 2, y + 2, w - 4, 24, PAL.night);
    drawText(ctx, d.title, x + w / 2, y + 7, { align: 'center', scale: 2, color: PAL.yellow, shadow: PAL.red1 });
    drawIcon(ctx, d.icon, x + 12, y + 36, t);
    drawTextBlock(ctx, d.text, x + 120, y + 38, w - 134, { color: PAL.mist, lineGap: 2 });
    button(ctx, x + w / 2 - 60, y + h - 30, 120, 20, 'ПОНЯЛ', isHot(ui, 'ack'), 'ack');
    drawText(ctx, 'ПРОБЕЛ', x + w / 2 + 68, y + h - 23, { font: 'tiny', color: PAL.steel });
  }

  function drawPerks(ctx, sim, ui, t) {
    const S = sim.S;
    dim(ctx);
    drawText(ctx, 'РЕТРО СПРИНТА ' + S.sprint, W / 2, 62, { align: 'center', scale: 3, color: PAL.yellow, shadow: PAL.red1 });
    drawText(ctx, 'Что улучшим? Выбери одно.', W / 2, 92, { align: 'center', color: PAL.mist });
    const n = S.perkChoices.length, cw = 156, gap = 12;
    const x0 = (W - (n * cw + (n - 1) * gap)) / 2;
    S.perkChoices.forEach((p, i) => {
      const x = x0 + i * (cw + gap), hot = isHot(ui, 'perk', i);
      const y = 112 - (hot ? 4 : 0);
      panel(ctx, x, y, cw, 128, { bg: hot ? PAL.slate : PAL.night, border: hot ? PAL.yellow : PAL.steel });
      // little emblem
      const cx = x + cw / 2, cy = y + 30;
      const hue = [PAL.amber, PAL.cyan, PAL.green3, PAL.violet2, PAL.rose][(p.id.charCodeAt(0) + p.id.length) % 5];
      for (let k = 0; k < 8; k++) { const a = t * 1.5 + k * Math.PI / 4; rect(ctx, cx + Math.cos(a) * 15 - 1, cy + Math.sin(a) * 15 - 1, 2, 2, hue); }
      disc(ctx, cx, cy, 11, PAL.ink); disc(ctx, cx, cy, 10, hue); disc(ctx, cx - 1, cy - 1, 7, mix(hue, PAL.white, 0.35));
      drawText(ctx, '★', cx - 2, cy - 4, { color: PAL.ink });
      const lines = wrapText(p.name, cw - 16, {});
      lines.forEach((l, k) => drawText(ctx, l, cx, y + 54 + k * 11, { align: 'center', color: PAL.yellow }));
      drawTextBlock(ctx, p.desc, x + 10, y + 60 + lines.length * 11, cw - 20, { color: PAL.mist, align: 'center' });
      const have = S.perks[p.id] || 0;
      if (have && p.max < 50) drawText(ctx, 'уже есть: ' + have, cx, y + 113, { font: 'tiny', align: 'center', color: PAL.fog });
      rect(ctx, x + 4, y + 4, 9, 9, PAL.slate); drawText(ctx, String(i + 1), x + 9, y + 6, { font: 'tiny', align: 'center', color: PAL.white });
      R(x, y, cw, 132, 'perk', { i });
    });
  }

  function drawOver(ctx, sim, ui, t, dt) {
    const S = sim.S;
    overT += dt;
    dim(ctx, Math.min(0.72, overT));
    if (overT < 0.5) return;
    const w = 380, h = 250, x = (W - w) / 2, y = 54;
    panel(ctx, x, y, w, h, { border: PAL.red2 });
    const jit = Math.floor(t * 10) % 7 === 0 ? 1 : 0;
    drawText(ctx, 'ПРОД УПАЛ', W / 2 + jit, y + 12, { align: 'center', scale: 4, color: PAL.red2, shadow: PAL.red0 });
    drawText(ctx, POSTMORTEMS[pm], W / 2, y + 50, { align: 'center', color: PAL.fog });
    const score = Math.round(S.score);
    drawText(ctx, 'ОЧКИ', x + 30, y + 72, { font: 'tiny', color: PAL.fog });
    drawText(ctx, String(score), x + 30, y + 80, { scale: 3, color: PAL.yellow, shadow: PAL.ink });
    drawText(ctx, ui.newBest ? 'НОВЫЙ РЕКОРД!' : 'рекорд: ' + ui.best, x + 30, y + 108, { color: ui.newBest && Math.floor(t * 4) % 2 ? PAL.white : PAL.amber });
    drawText(ctx, 'ГРЕЙД', x + 30, y + 128, { font: 'tiny', color: PAL.fog });
    drawText(ctx, rankFor(score), x + 30, y + 137, { color: PAL.cyan });
    const st = S.stats;
    const rows = [
      ['Спринт', S.sprint], ['Тасков в проде', st.delivered], ['Багов поймано', st.caught], ['Хотфиксов', st.hotfix],
      ['Починок', st.fixed], ['Джунов вразумил', st.shooed], ['Митингов пережил', st.meetings], ['Протекло в прод', st.leaks], ['Лучший стрик', st.bestStreak],
    ];
    rows.forEach(([k, v], i) => {
      const ry = y + 72 + i * 13;
      drawText(ctx, k, x + 196, ry, { color: PAL.mist });
      drawText(ctx, String(v), x + w - 24, ry, { align: 'right', color: PAL.white });
      rect(ctx, x + 196, ry + 10, w - 220, 1, PAL.night);
    });
    if (overT > 1.2) {
      button(ctx, x + w / 2 - 80, y + h - 34, 160, 22, 'ЕЩЁ ОДИН СПРИНТ', isHot(ui, 'restart'), 'restart');
    }
    scaled(ctx, x + 108, y + 92, 40, 64, 2, (g) => drawPerson(g, 16, 61, LOOKS.kost, { dir: 1, anim: 'panic', t }));
  }

  function drawTitle(ctx, sim, ui, t) {
    dim(ctx, 0.45);
    const title = 'БУДНИ КОСТЯНА';
    const y = 62 + Math.round(Math.sin(t * 1.6) * 2);
    drawText(ctx, title, W / 2 + 3, y + 3, { align: 'center', scale: 5, color: PAL.ink });
    drawText(ctx, title, W / 2, y, { align: 'center', scale: 5, color: PAL.orange, shadow: PAL.red1, outline: PAL.ink });
    // shine sweep
    ctx.save();
    const sx = ((t * 160) % 900) - 120;
    ctx.beginPath(); ctx.rect(sx, y - 4, 26, 44); ctx.clip();
    drawText(ctx, title, W / 2, y, { align: 'center', scale: 5, color: PAL.yellow });
    ctx.restore();
    drawText(ctx, 'собери идеальный AI-пайплайн. ну или хотя бы доживи до пятницы', W / 2, y + 48, { align: 'center', color: PAL.mist, shadow: PAL.ink });

    panel(ctx, 150, 150, 340, 96, { bg: PAL.navy, border: PAL.steel });
    const rows = [
      ['●', PAL.cyan, 'Ставь агентов, тесты и guardrail-ы на конвейер'],
      ['●', PAL.red2, 'Чини, что ломается. Бей баги руками'],
      ['●', PAL.lime, 'Гоняй джунов, пиши доки, терпи митинги'],
      ['●', PAL.yellow, 'Следи за бюджетом и задержкой'],
      ['●', PAL.violet3, 'Мышь или тач. Клавиши 1–8, ПРОБЕЛ, P, M'],
    ];
    rows.forEach(([b, c, s], i) => { drawText(ctx, b, 162, 160 + i * 16, { color: c }); drawText(ctx, s, 174, 160 + i * 16, { color: PAL.mist }); });

    if (Math.floor(t * 2) % 2) drawText(ctx, 'КЛИКНИ, ЧТОБЫ НАЧАТЬ', W / 2, 262, { align: 'center', scale: 2, color: PAL.white, shadow: PAL.ink });
    if (ui.best > 0) drawText(ctx, 'рекорд: ' + ui.best + '  ·  ' + rankFor(ui.best), W / 2, 286, { align: 'center', color: PAL.amber, shadow: PAL.ink });
    R(0, 0, W, H, 'start');
    // mute stays reachable
    const x0 = W - 16;
    rect(ctx, x0, 3, 12, 13, PAL.ink); rect(ctx, x0 + 1, 4, 10, 11, PAL.slate);
    rect(ctx, x0 + 2, 8, 2, 3, PAL.white); rect(ctx, x0 + 4, 7, 1, 5, PAL.white); rect(ctx, x0 + 5, 6, 1, 7, PAL.white);
    if (ui.muted) { line(ctx, x0 + 7, 7, x0 + 10, 11, PAL.red2); line(ctx, x0 + 10, 7, x0 + 7, 11, PAL.red2); } else rect(ctx, x0 + 8, 7, 1, 5, PAL.white);
    R(x0, 2, 13, 15, 'mute');
  }

  function drawPause(ctx, ui, t) {
    dim(ctx, 0.7);
    drawText(ctx, 'ПАУЗА', W / 2, 120, { align: 'center', scale: 5, color: PAL.yellow, shadow: PAL.red1 });
    drawText(ctx, 'Костян пьёт кофе', W / 2, 168, { align: 'center', color: PAL.mist });
    button(ctx, W / 2 - 70, 190, 140, 22, 'ПРОДОЛЖИТЬ', isHot(ui, 'resume'), 'resume');
    button(ctx, W / 2 - 70, 218, 140, 22, 'ЗАНОВО', isHot(ui, 'restart'), 'restart', {}, PAL.red1);
    void t;
  }

  // ------------------------------------------------------------ frame
  function draw(ctx, sim, ui, t, dt) {
    regions = [];
    const S = sim.S;
    drawScene(ctx, sim, ui, t, dt);
    if (ui.mode === 'title') { drawTitle(ctx, sim, ui, t); return; }
    drawStatus(ctx, sim, ui, t);
    drawHud(ctx, sim, ui, t, dt);
    drawInventory(ctx, sim, ui, t);
    if (ui.mode === 'game') drawCoach(ctx, sim, ui, t);

    // hint under the cursor for HUD meters
    if (ui.hover && ui.hover.kind === 'hint') {
      const w = textWidth(ui.hover.hint, {}) + 12;
      const x = clamp(ui.px - w / 2, 2, W - w - 2);
      panel(ctx, x, 22, w, 17, { bg: PAL.ink, border: PAL.mist });
      drawText(ctx, ui.hover.hint, x + 6, 27, { color: PAL.mist });
    }

    // thing being dragged
    if (ui.drag && ui.drag.moved && S.phase === 'play') {
      const it = ui.drag.item;
      const type = it.kind === 'card' ? it.type : S.slots[it.slot].mod && S.slots[it.slot].mod.type;
      if (type && MODS[type]) { ctx.globalAlpha = 0.8; drawMachineAt(ctx, ui.px - 26, ui.py - 24, type, t, false, 38); ctx.globalAlpha = 1; }
    }

    if (ui.mode === 'pause') { regions = []; drawPause(ctx, ui, t); return; }
    if (S.phase === 'intro') { regions = []; drawIntro(ctx, sim, ui, t); }
    else if (S.phase === 'perk') { regions = []; drawPerks(ctx, sim, ui, t); }
    else if (S.phase === 'over') { regions = []; drawOver(ctx, sim, ui, t, dt); }
  }

  function hit(x, y) {
    for (let i = regions.length - 1; i >= 0; i--) {
      const r = regions[i];
      if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return r;
    }
    return null;
  }

  function reset() { particles.length = 0; floaters.length = 0; bubbles.length = 0; toasts.length = 0; banner = null; shake = redFlash = prodFlash = 0; hpShown = 100; scoreShown = 0; }

  return { draw, handleFx, hit, reset, CARDS };
}
