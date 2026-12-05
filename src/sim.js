// Game rules. No DOM in here, so the same code runs in the browser and in Node tests.
import { rng } from './gfx.js';
import { MODS, PERKS, THREATS, SAY, SLOT_COUNT, slotX, SPAWN_X, PROD_X } from './data.js';

const VALUE_PTS = [0, 10, 25, 45, 70];
const DOOR_X = -26;

export function createSim(seed = 12345) {
  const rand = rng(seed);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const fx = [];
  const emit = (type, data) => { fx.push(Object.assign({ type }, data)); };

  const S = {
    phase: 'intro', introQueue: ['start'], seen: new Set(['start']),
    t: 0, sprint: 1, sprintT: 0, sprintLen: 45,
    hp: 100, maxHp: 100, score: 0, streak: 0,
    slots: Array.from({ length: SLOT_COUNT }, () => ({ mod: null })), slotsOpen: 5,
    packets: [], nextId: 1, spawnT: 1.5, processed: 0,
    k: { x: 300, dir: 1, anim: 'idle', cur: null, queue: [], workT: 0, moving: false },
    npcs: [],
    docsT: 0, docsMax: 1,
    cut: null, meeting: null, wave: 0,
    budgetCap: 14, slaCap: 9,
    unlocked: new Set(['agent', 'linter', 'unit', 'remove']),
    P: { speed: 1, work: 1, meeting: 1, docsDur: 30, docsWork: 1, rogue: 1, agentCost: 0, agentLat: 0, junior: 1, ci: 0, duck: false, policy: 0 },
    perks: {}, perkChoices: null,
    timers: {},
    stats: { delivered: 0, caught: 0, hotfix: 0, leaks: 0, meetings: 0, shooed: 0, docs: 0, fixed: 0, bestStreak: 0, dmg: {} },
    fx,
  };

  // ---------- derived numbers ----------
  const costOf = (type) => Math.max(1, MODS[type].cost - (type === 'agent' ? S.P.agentCost : 0));
  const latOf = (type) => Math.max(0, MODS[type].lat - (type === 'agent' ? S.P.agentLat : 0));
  const sumCost = () => S.slots.reduce((a, s) => a + (s.mod ? costOf(s.mod.type) : 0), 0);
  const sumLat = () => S.slots.reduce((a, s) => a + (s.mod ? latOf(s.mod.type) : 0), 0);
  const capBudget = () => Math.max(5, S.budgetCap - (S.cut && S.cut.kind === 'budget' ? S.cut.amount : 0));
  const capSla = () => Math.max(3, S.slaCap - (S.cut && S.cut.kind === 'sla' ? S.cut.amount : 0));
  const mult = () => 1 + Math.min(6, Math.floor(S.streak / 6)) * 0.5;
  const beltSpeed = () => (24 + 2.2 * Math.min(S.sprint, 14)) * Math.max(0.5, 1 - 0.035 * sumLat());
  const maxBug = () => Math.min(7, 1 + Math.floor(S.sprint / 2));
  const dmgOf = (mod, kind) => {
    const d = MODS[mod.type];
    if (kind === 'bug') return (d.bug || 0) + ((mod.type === 'unit' || mod.type === 'e2e') ? S.P.ci : 0);
    return (d.hallu || 0) + (mod.type === 'guard' ? S.P.policy : 0);
  };
  const isChecker = (type) => type !== 'agent';
  const busy = () => !!S.meeting && S.meeting.phase !== 'warn';

  function say(who, key, extra) {
    emit('say', Object.assign({ who, text: pick(SAY[key]) }, extra));
  }

  function intro(key) {
    if (S.seen.has(key)) return;
    S.seen.add(key);
    S.introQueue.push(key);
    S.phase = 'intro';
  }

  function hurt(dmg, x, why) {
    S.stats.dmg[why] = (S.stats.dmg[why] || 0) + dmg;
    S.hp = Math.max(0, S.hp - dmg);
    S.streak = 0;
    emit('damage', { dmg, x });
  }

  // ---------- commands from the player ----------
  function enqueue(a) {
    if (S.phase !== 'play' || busy()) { emit('deny', {}); return false; }
    const k = S.k;
    const all = k.cur ? [k.cur, ...k.queue] : k.queue;
    if (all.some((q) => q.type === a.type && q.slot === a.slot && q.id === a.id && q.type !== 'move')) return false;
    if (a.type === 'move') {
      k.queue = k.queue.filter((q) => q.type !== 'move');
      if (k.cur && k.cur.type === 'move') k.cur = null;
    }
    if (k.queue.length >= 5) { emit('deny', { reason: 'Слишком много дел' }); return false; }
    // urgent stuff jumps ahead of plain walking
    k.queue.push(a);
    return true;
  }

  function canInstall(slot, type, quiet) {
    const no = (reason) => { if (!quiet) emit('deny', { reason, slot }); return false; };
    if (slot < 0 || slot >= S.slotsOpen) return no('Место закрыто');
    if (!S.unlocked.has(type)) return no('Ещё не открыто');
    const old = S.slots[slot].mod;
    const dc = costOf(type) - (old ? costOf(old.type) : 0);
    const dl = latOf(type) - (old ? latOf(old.type) : 0);
    if (dc > 0 && sumCost() + dc > capBudget()) return no('Нет бюджета');
    if (dl > 0 && sumLat() + dl > capSla()) return no('Слишком медленно');
    return true;
  }

  const cmd = {
    install(slot, type) { return canInstall(slot, type) && enqueue({ type: 'install', slot, mod: type }); },
    remove(slot) { return !!S.slots[slot]?.mod && enqueue({ type: 'remove', slot }); },
    swap(a, b) {
      if (a === b || a >= S.slotsOpen || b >= S.slotsOpen || !S.slots[a].mod) return false;
      return enqueue({ type: 'swap', slot: a, to: b });
    },
    fix(slot) { return !!S.slots[slot]?.mod?.fault && enqueue({ type: 'fix', slot }); },
    hotfix(id) { return S.packets.some((p) => p.id === id && p.bad) && enqueue({ type: 'hotfix', id }); },
    shoo(id) { return S.npcs.some((n) => n.id === id && n.kind === 'junior' && n.state !== 'leave') && enqueue({ type: 'shoo', id }); },
    docs() {
      if (!S.unlocked.has('docs')) { emit('deny', { reason: 'Ещё не открыто' }); return false; }
      return enqueue({ type: 'docs' });
    },
    move(x) { return enqueue({ type: 'move', x: Math.max(20, Math.min(620, x)) }); },
    cancel() { S.k.queue.length = 0; if (S.k.cur && S.k.cur.type === 'move') S.k.cur = null; },
    nod() {
      if (S.phase === 'play' && S.meeting && S.meeting.phase === 'in') {
        S.meeting.t -= 0.22;
        S.meeting.nod = 1;
        emit('nod', {});
        if (rand() < 0.3) say('kostMeeting', 'nod');
      }
    },
    ack() {
      if (S.phase !== 'intro') return;
      S.introQueue.shift();
      if (!S.introQueue.length) S.phase = 'play';
    },
    perk(i) {
      if (S.phase !== 'perk' || !S.perkChoices[i]) return;
      applyPerk(S.perkChoices[i].id);
      S.perkChoices = null;
      S.phase = 'play';
      startSprint(S.sprint + 1);
    },
  };

  // ---------- perks and sprints ----------
  function applyPerk(id) {
    S.perks[id] = (S.perks[id] || 0) + 1;
    const P = S.P;
    if (id === 'slot') S.slotsOpen = Math.min(SLOT_COUNT, S.slotsOpen + 1);
    else if (id === 'budget') S.budgetCap += 4;
    else if (id === 'sla') S.slaCap += 3;
    else if (id === 'coffee') P.speed *= 1.25;
    else if (id === 'keys') P.work *= 0.7;
    else if (id === 'hardstop') P.meeting *= 0.65;
    else if (id === 'wiki') { P.docsWork *= 0.5; P.docsDur *= 1.5; }
    else if (id === 'rollback') S.hp = Math.min(S.maxHp, S.hp + 35);
    else if (id === 'prompt') P.rogue *= 1.3;
    else if (id === 'cheap') P.agentCost += 1;
    else if (id === 'cache') P.agentLat += 1;
    else if (id === 'mentor') P.junior *= 1.3;
    else if (id === 'ci') P.ci += 1;
    else if (id === 'duck') P.duck = true;
    else if (id === 'policy') P.policy += 2;
    emit('perk', { id });
  }

  function rollPerks() {
    const pool = PERKS.filter((p) => {
      if ((S.perks[p.id] || 0) >= p.max) return false;
      if (p.id === 'slot' && S.slotsOpen >= SLOT_COUNT) return false;
      if (p.id === 'rollback' && S.hp > 70) return false;
      if (p.id === 'hardstop' && S.sprint < 4) return false;
      if ((p.id === 'wiki' || p.id === 'mentor') && S.sprint < 3) return false;
      if ((p.id === 'prompt' || p.id === 'policy') && S.sprint < 2) return false;
      return true;
    });
    const out = [];
    while (out.length < 3 && pool.length) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
    return out;
  }

  function interval(key) {
    const th = THREATS[key];
    let v = Math.max(th.min, th.base * Math.pow(0.88, S.sprint - th.from)) * (0.75 + rand() * 0.5);
    if (key === 'rogue') v *= S.P.rogue;
    if (key === 'junior') v *= S.P.junior;
    return v;
  }

  function startSprint(n) {
    S.sprint = n;
    S.sprintT = 0;
    let delay = 6;
    for (const key of Object.keys(THREATS)) {
      if (THREATS[key].from === n) { S.timers[key] = S.t + delay; delay += 11; }
    }
    const fresh = [];
    for (const type of Object.keys(MODS)) {
      if (MODS[type].from === n && !S.unlocked.has(type)) { S.unlocked.add(type); fresh.push(type); }
    }
    if (n === 3) { S.unlocked.add('docs'); fresh.push('docs'); }
    emit('sprint', { n, fresh });
  }

  // ---------- threats ----------
  const openMods = () => {
    const out = [];
    for (let i = 0; i < S.slotsOpen; i++) if (S.slots[i].mod) out.push(i);
    return out;
  };

  function makeRogue(slot) {
    const m = S.slots[slot].mod;
    m.fault = true; m.faultT = 0;
    emit('rogue', { slot });
    emit('say', { who: 'slot', slot, text: pick(SAY.rogue) });
    intro('rogue');
  }

  function triggerThreat(key) {
    const s = S.sprint;
    if (key === 'rogue') {
      const agents = openMods().filter((i) => S.slots[i].mod.type === 'agent' && !S.slots[i].mod.fault);
      if (!agents.length) return 3;
      if (busy() && s < 7) return 2; // early on, agents wait until Kostyan is back
      makeRogue(pick(agents));
      if (s >= 9 && agents.length > 1 && rand() < 0.35) makeRogue(pick(agents.filter((i) => !S.slots[i].mod.fault)));
    } else if (key === 'junior') {
      const mods = openMods();
      if (!mods.length) return 4;
      const n = s >= 8 && rand() < 0.4 ? 2 : 1;
      for (let i = 0; i < n; i++) {
        S.npcs.push({
          id: S.nextId++, kind: 'junior', x: DOOR_X - i * 30, dir: 1, state: 'come', t: 0,
          slot: pick(mods), speed: Math.min(105, 58 + 3 * s), fiddle: Math.max(1.6, 3.3 - 0.12 * s),
        });
      }
      emit('junior', {});
      say('npc', 'juniorCome', { id: S.nextId - 1 });
      intro('junior');
    } else if (key === 'meeting') {
      if (S.meeting || (S.cut && overCap())) return 4;
      S.meeting = { phase: 'warn', t: 4, dur: (6.5 + rand() * 4 + Math.min(4, s * 0.25)) * S.P.meeting, nod: 0, sayT: 1 };
      emit('meetingWarn', {});
      intro('meeting');
    } else if (key === 'cut') {
      if (S.cut || S.meeting) return 5;
      const kind = rand() < 0.55 ? 'budget' : 'sla';
      const amount = kind === 'budget' ? 3 + Math.floor(rand() * 2) + Math.floor(s / 6) : 2 + Math.floor(rand() * 2) + Math.floor(s / 9);
      S.cut = { kind, amount, grace: Math.max(5.5, 10 - s * 0.2), graceMax: 0, t: 20, punished: false, wasOver: false };
      S.cut.graceMax = S.cut.grace;
      S.npcs.push({ id: S.nextId++, kind: 'boss', x: 670, dir: -1, state: 'come', t: 0, speed: 70 });
      emit('boss', { kind });
      say('npc', kind === 'budget' ? 'bossBudget' : 'bossSla', { id: S.nextId - 1 });
      intro('cut');
    } else if (key === 'flaky') {
      const list = openMods().filter((i) => isChecker(S.slots[i].mod.type) && !S.slots[i].mod.fault);
      if (!list.length) return 4;
      const slot = pick(list);
      S.slots[slot].mod.fault = true; S.slots[slot].mod.faultT = 0;
      emit('flaky', { slot });
      emit('say', { who: 'slot', slot, text: 'FLAKY' });
      intro('flaky');
    } else if (key === 'wave') {
      S.wave = 3 + Math.min(5, Math.floor(s / 3));
      emit('wave', {});
      intro('wave');
    }
    return interval(key);
  }

  const overCap = () => sumCost() > capBudget() || sumLat() > capSla();

  // ---------- Kostyan ----------
  function actionTarget(a) {
    const k = S.k;
    if (a.type === 'hotfix') {
      const p = S.packets.find((q) => q.id === a.id);
      return p && p.bad ? p.x : null;
    }
    if (a.type === 'shoo') {
      const n = S.npcs.find((q) => q.id === a.id);
      return n && n.state !== 'leave' ? n.x + (k.x < n.x ? -14 : 14) : null;
    }
    if (a.type === 'docs') return k.x;
    if (a.type === 'move') return a.x;
    return slotX(a.slot);
  }

  const DUR = { install: 0.45, remove: 0.3, swap: 0.5, fix: 0.7, hotfix: 0.14, shoo: 0.4, docs: 2.2, move: 0 };

  function finishAction(a) {
    const k = S.k;
    if (a.type === 'install') {
      if (!canInstall(a.slot, a.mod)) return;
      S.slots[a.slot].mod = { type: a.mod, fault: false, faultT: 0, born: S.t, hit: 0 };
      emit('place', { slot: a.slot, mod: a.mod });
    } else if (a.type === 'remove') {
      if (!S.slots[a.slot].mod) return;
      emit('remove', { slot: a.slot, mod: S.slots[a.slot].mod.type });
      S.slots[a.slot].mod = null;
    } else if (a.type === 'swap') {
      const A = S.slots[a.slot], B = S.slots[a.to];
      if (!A.mod) return;
      const tmp = A.mod; A.mod = B.mod; B.mod = tmp;
      emit('swap', { a: a.slot, b: a.to });
    } else if (a.type === 'fix') {
      const m = S.slots[a.slot].mod;
      if (!m || !m.fault) return;
      m.fault = false; m.faultT = 0;
      S.stats.fixed++;
      emit('fix', { slot: a.slot, mod: m.type });
      if (m.type === 'agent' && rand() < 0.5) say('kost', 'kostFix');
    } else if (a.type === 'hotfix') {
      const p = S.packets.find((q) => q.id === a.id);
      if (!p || !p.bad) return;
      const pts = (S.P.duck ? 25 : 5) * mult();
      S.score += pts;
      if (S.P.duck) S.hp = Math.min(S.maxHp, S.hp + 2);
      S.stats.hotfix++;
      emit('hotfix', { x: p.x, kind: p.bad, pts });
      p.bad = null; p.size = 0;
      if (rand() < 0.3) say('kost', 'kostHotfix');
    } else if (a.type === 'shoo') {
      const n = S.npcs.find((q) => q.id === a.id);
      if (!n || n.state === 'leave') return;
      n.state = 'leave'; n.dir = -1;
      S.stats.shooed++;
      S.score += 10 * mult();
      emit('shoo', { x: n.x });
      say('npc', 'juniorShoo', { id: n.id });
    } else if (a.type === 'docs') {
      S.docsT = S.docsMax = S.P.docsDur;
      S.stats.docs++;
      emit('docs', { x: k.x });
      say('kost', 'kostDocs');
    }
  }

  function updateKostyan(dt) {
    const k = S.k;
    const speed = 165 * S.P.speed;
    k.moving = false;
    if (S.meeting && S.meeting.phase !== 'warn') {
      const m = S.meeting;
      if (m.phase === 'go') {
        k.x -= speed * dt; k.dir = -1; k.moving = true; k.anim = 'run';
        if (k.x <= DOOR_X) { m.phase = 'in'; m.t = m.dur; emit('meetingStart', {}); }
      } else if (m.phase === 'in') {
        k.anim = 'away';
        m.t -= dt;
        m.nod = Math.max(0, m.nod - dt * 4);
        m.sayT -= dt;
        if (m.sayT <= 0) { m.sayT = 1.6 + rand() * 1.2; say('meeting', 'meeting'); }
        if (m.t <= 0) { m.phase = 'back'; S.stats.meetings++; emit('meetingEnd', {}); }
      } else if (m.phase === 'back') {
        k.x += speed * dt; k.dir = 1; k.moving = true; k.anim = 'run';
        if (k.x >= 40) { S.meeting = null; S.timers.meeting = S.t + interval('meeting'); say('kost', 'kostBack'); }
      }
      return;
    }
    if (!k.cur) {
      k.cur = k.queue.shift() || null;
      k.workT = 0;
    }
    const a = k.cur;
    if (!a) { k.anim = 'idle'; return; }
    const tx = actionTarget(a);
    if (tx === null) { k.cur = null; return; }
    const reach = a.type === 'hotfix' ? 12 : a.type === 'shoo' ? 8 : 3;
    const dx = tx - k.x;
    if (Math.abs(dx) > reach) {
      const step = Math.min(Math.abs(dx), speed * dt);
      k.x += Math.sign(dx) * step;
      k.dir = dx < 0 ? -1 : 1;
      k.moving = true; k.anim = 'run';
      k.workT = 0;
      return;
    }
    const dur = (a.type === 'docs' ? DUR.docs * S.P.docsWork : DUR[a.type]) * S.P.work;
    k.anim = a.type === 'docs' ? 'type' : a.type === 'hotfix' ? 'smash' : a.type === 'shoo' ? 'talk' : a.type === 'move' ? 'idle' : 'work';
    k.workT += dt;
    k.workDur = dur;
    if (k.workT >= dur) { finishAction(a); k.cur = null; k.workT = 0; }
  }

  // ---------- NPCs ----------
  function mischief(n) {
    const mods = openMods();
    if (!mods.length) return;
    const checkers = mods.filter((i) => isChecker(S.slots[i].mod.type) && !S.slots[i].mod.fault);
    const r = rand();
    if (r < 0.5 && S.slotsOpen > 1) {
      const a = S.slots[n.slot].mod ? n.slot : pick(mods);
      let b = a;
      // prefer a swap that really changes the order
      for (let i = 0; i < 8 && (b === a || (S.slots[b].mod && S.slots[b].mod.type === S.slots[a].mod.type)); i++) b = Math.floor(rand() * S.slotsOpen);
      if (b !== a) {
        const tmp = S.slots[a].mod; S.slots[a].mod = S.slots[b].mod; S.slots[b].mod = tmp;
        emit('mischief', { kind: 'swap', a, b });
        return;
      }
    }
    if (r < 0.78 && checkers.length) {
      const slot = pick(checkers);
      S.slots[slot].mod.fault = true; S.slots[slot].mod.faultT = 0;
      emit('mischief', { kind: 'disable', a: slot });
      emit('say', { who: 'slot', slot, text: '// disable' });
      return;
    }
    S.packets.push({ id: S.nextId++, x: n.x, val: 0, bad: 'bug', size: Math.min(9, maxBug() + 1), born: S.t });
    emit('mischief', { kind: 'push', x: n.x });
    emit('bug', { x: n.x });
  }

  function updateNpcs(dt) {
    for (const n of S.npcs) {
      n.t += dt;
      n.moving = false;
      if (n.kind === 'junior') {
        if (n.state === 'come') {
          const tx = slotX(n.slot) - 10;
          if (n.x < tx) { n.x += n.speed * dt; n.dir = 1; n.moving = true; }
          else if (S.docsT > 0) { n.state = 'read'; n.t = 0; say('npc', 'juniorDocs', { id: n.id }); emit('docsUsed', { x: n.x }); }
          else { n.state = 'fiddle'; n.t = 0; }
        } else if (n.state === 'read') {
          if (n.t > 1.3) { n.state = 'leave'; n.dir = -1; }
        } else if (n.state === 'fiddle') {
          n.progress = n.t / n.fiddle;
          if (S.docsT > 0) { n.state = 'read'; n.t = 0; say('npc', 'juniorDocs', { id: n.id }); }
          else if (n.t >= n.fiddle) {
            mischief(n);
            say('npc', 'juniorDone', { id: n.id });
            n.state = 'leave'; n.dir = -1;
          }
        } else if (n.state === 'leave') {
          n.x -= n.speed * 1.5 * dt; n.moving = true;
          if (n.x < DOOR_X - 10) n.dead = true;
        }
      } else if (n.kind === 'boss') {
        if (n.state === 'come') {
          if (n.x > 606) { n.x -= n.speed * dt; n.moving = true; n.dir = -1; } else { n.state = 'wait'; n.t = 0; }
        } else if (n.state === 'leave') {
          n.x += n.speed * dt; n.moving = true; n.dir = 1;
          if (n.x > 680) n.dead = true;
        }
      }
    }
    if (S.npcs.some((n) => n.dead)) S.npcs = S.npcs.filter((n) => !n.dead);
  }

  function updateCut(dt) {
    const c = S.cut;
    if (!c) return;
    c.t -= dt;
    const over = overCap();
    const boss = S.npcs.find((n) => n.kind === 'boss');
    if (over && !c.punished) {
      c.wasOver = true;
      c.grace -= dt;
      if (c.grace <= 0) {
        c.punished = true;
        let guard = 0;
        while (overCap() && guard++ < 8) {
          const budget = sumCost() > capBudget();
          let best = -1, bv = -1;
          for (let i = 0; i < SLOT_COUNT; i++) {
            const m = S.slots[i].mod;
            if (!m) continue;
            const v = budget ? costOf(m.type) : latOf(m.type);
            if (v > bv) { bv = v; best = i; }
          }
          if (best < 0) break;
          emit('remove', { slot: best, mod: S.slots[best].mod.type, forced: true });
          S.slots[best].mod = null;
        }
        hurt(10, 590, 'boss');
        emit('punish', {});
        if (boss) say('npc', 'bossPunish', { id: boss.id });
      }
    } else if (!over && c.wasOver && !c.punished && !c.praised) {
      c.praised = true;
      if (boss) say('npc', 'bossOk', { id: boss.id });
    }
    if (c.t <= 0) {
      S.cut = null;
      S.timers.cut = S.t + interval('cut');
      if (boss) { boss.state = 'leave'; }
      emit('cutEnd', {});
    }
  }

  // ---------- packets ----------
  function processPacket(p, slot) {
    const m = S.slots[slot].mod;
    if (!m) return;
    const x = slotX(slot);
    if (m.type === 'agent') {
      m.hit = S.t;
      if (m.fault) {
        p.bad = 'hallu';
        p.size = Math.min(9, 2 + Math.floor(S.sprint / 3) + Math.min(2, Math.floor(m.faultT / 8)));
        p.val = 0;
        emit('hallu', { x, slot });
        return;
      }
      p.val = Math.min(4, p.val + 1);
      S.processed++;
      emit('work', { slot, x, val: p.val });
      const pBug = Math.min(0.5, 0.15 + 0.03 * S.sprint);
      if (S.processed > 2 && rand() < pBug) {
        if (p.bad === 'bug') p.size = Math.min(9, p.size + 1);
        else if (!p.bad) { p.bad = 'bug'; p.size = 1 + Math.floor(rand() * maxBug()); }
        emit('bug', { x, slot });
        intro('bug');
      }
      return;
    }
    if (!p.bad) { emit('pass', { slot }); return; }
    if (m.fault) { emit('miss', { slot, x }); return; }
    const d = dmgOf(m, p.bad);
    if (d <= 0) { emit('pass', { slot }); return; }
    m.hit = S.t;
    p.size -= d;
    const killed = p.size <= 0;
    emit('zap', { slot, x, kind: p.bad, dmg: d, killed, mod: m.type });
    if (killed) {
      S.stats.caught++;
      S.score += 2 * mult();
      p.bad = null; p.size = 0;
    }
  }

  function updatePackets(dt) {
    const v = beltSpeed();
    S.spawnT -= dt;
    if (S.spawnT <= 0) {
      S.spawnT += Math.max(0.75, 1.85 - 0.08 * S.sprint) * (24 + 2.2 * Math.min(S.sprint, 14)) / v;
      const p = { id: S.nextId++, x: SPAWN_X, val: 0, bad: null, size: 0, born: S.t };
      if (S.wave > 0) {
        S.wave--;
        p.bad = 'bug'; p.size = Math.min(9, maxBug() + 1);
        emit('bug', { x: SPAWN_X });
      }
      S.packets.push(p);
    }
    for (const p of S.packets) {
      const px = p.x;
      p.x += v * dt;
      for (let i = 0; i < SLOT_COUNT; i++) {
        const cx = slotX(i);
        if (px < cx && p.x >= cx) processPacket(p, i);
      }
      if (p.x >= PROD_X) {
        p.dead = true;
        if (p.bad) {
          const dmg = 2 + 2 * p.size;
          S.stats.leaks++;
          emit('leak', { kind: p.bad, size: p.size, dmg });
          hurt(dmg, PROD_X, p.bad);
          if (rand() < 0.4) say('kost', 'kostLeak');
        } else if (p.val > 0) {
          const before = mult();
          S.streak++;
          S.stats.bestStreak = Math.max(S.stats.bestStreak, S.streak);
          const pts = VALUE_PTS[p.val] * mult();
          S.score += pts;
          S.stats.delivered++;
          S.hp = Math.min(S.maxHp, S.hp + 0.4);
          emit('deliver', { val: p.val, pts, combo: mult() > before ? mult() : 0 });
        } else {
          // an empty task in prod: nobody did the work
          emit('deliver', { val: 0, pts: 0 });
          if (S.t > 14) { S.hp = Math.max(0, S.hp - 2); S.stats.dmg.raw = (S.stats.dmg.raw || 0) + 2; emit('raw', {}); }
        }
      }
    }
    if (S.packets.some((p) => p.dead)) S.packets = S.packets.filter((p) => !p.dead);
  }

  // ---------- main update ----------
  function update(dt) {
    if (S.phase !== 'play') return;
    S.t += dt;

    for (const key of Object.keys(THREATS)) {
      if (S.sprint >= THREATS[key].from && S.timers[key] !== undefined && S.t >= S.timers[key]) {
        S.timers[key] = S.t + triggerThreat(key);
        if (S.phase !== 'play') return; // an intro card popped up
      }
    }

    if (S.meeting && S.meeting.phase === 'warn') {
      S.meeting.t -= dt;
      if (S.meeting.t <= 0) {
        S.meeting.phase = 'go';
        S.k.queue.length = 0; S.k.cur = null;
        say('kost', 'kostMeet');
      }
    }

    updateKostyan(dt);
    updateNpcs(dt);
    updatePackets(dt);
    updateCut(dt);

    for (const s of S.slots) if (s.mod && s.mod.fault) s.mod.faultT += dt;

    if (S.docsT > 0) {
      S.docsT -= dt;
      if (S.docsT <= 0) { S.docsT = 0; emit('docsExpired', {}); }
    }

    if (S.hp <= 0) {
      S.phase = 'over';
      emit('over', {});
      return;
    }

    S.sprintT += dt;
    if (S.sprintT >= S.sprintLen && !S.meeting && !S.cut) {
      S.perkChoices = rollPerks();
      if (S.perkChoices.length) { S.phase = 'perk'; emit('retro', {}); }
      else startSprint(S.sprint + 1);
    }
  }

  S.timers = {};
  emit('sprint', { n: 1, fresh: [] });

  return {
    S, cmd, update, canInstall,
    costOf, latOf, sumCost, sumLat, capBudget, capSla, mult, beltSpeed, overCap, dmgOf,
  };
}
