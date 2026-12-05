// Headless playthroughs. Run with: node tests/sim.test.mjs
// A do-nothing player has to lose early, a careful bot has to get far, and nobody survives forever.
import assert from 'node:assert/strict';
import { createSim } from '../src/sim.js';
import { MODS, PERKS, INTROS, SAY, slotX } from '../src/data.js';

const DT = 1 / 60;

function runGame(seed, bot, maxMinutes = 40) {
  const sim = createSim(seed);
  const { S } = sim;
  const seenFx = new Set();
  let think = 0;
  for (let i = 0; i < maxMinutes * 60 * 60; i++) {
    if (S.phase === 'over') break;
    if (S.phase === 'intro') { assert.ok(INTROS[S.introQueue[0]], 'intro text exists: ' + S.introQueue[0]); sim.cmd.ack(); continue; }
    if (S.phase === 'perk') { bot.perk(sim); continue; }
    think -= DT;
    if (think <= 0) { think = bot.react; bot.play(sim); }
    sim.update(DT);
    for (const e of S.fx) seenFx.add(e.type);
    S.fx.length = 0;
    assert.ok(S.hp >= 0 && S.hp <= S.maxHp, 'hp in range');
    assert.ok(Number.isFinite(S.score), 'score finite');
    assert.ok(S.packets.length < 80, 'packets do not pile up');
    assert.ok(S.npcs.length < 10, 'npcs do not pile up');
  }
  return { sprint: S.sprint, score: Math.round(S.score), time: Math.round(S.t), over: S.phase === 'over', stats: S.stats, seenFx };
}

const lazy = { react: 1, play() {}, perk(sim) { sim.cmd.perk(0); } };

const careful = {
  react: 0.25,
  perk(sim) {
    const want = ['slot', 'budget', 'rollback', 'sla', 'ci', 'policy', 'keys', 'coffee'];
    const ch = sim.S.perkChoices;
    let best = 0, rank = 99;
    ch.forEach((p, i) => { const r = want.indexOf(p.id); if (r >= 0 && r < rank) { rank = r; best = i; } });
    sim.cmd.perk(best);
  },
  play(sim) {
    const { S, cmd } = sim;
    if (S.meeting && S.meeting.phase === 'in') { cmd.nod(); return; }
    if (S.k.cur || S.k.queue.length) return;
    // 1. cap trouble: drop the priciest checker
    if (sim.overCap()) {
      const order = ['e2e', 'linter', 'valid', 'unit', 'guard', 'agent'];
      for (const t of order) {
        const i = S.slots.findIndex((s) => s.mod && s.mod.type === t);
        if (i >= 0) { cmd.remove(i); return; }
      }
    }
    // 2. faults
    const f = S.slots.findIndex((s) => s.mod && s.mod.fault);
    if (f >= 0) { cmd.fix(f); return; }
    // 3. juniors
    const j = S.npcs.find((n) => n.kind === 'junior' && n.state !== 'leave' && n.state !== 'read');
    if (j && S.docsT <= 0) { cmd.shoo(j.id); return; }
    // 4. bad packets that passed the last checker
    const danger = S.packets.filter((p) => p.bad && p.x > slotX(S.slotsOpen - 1) - 30).sort((a, b) => b.x - a.x)[0];
    if (danger) { cmd.hotfix(danger.id); return; }
    // 5. docs
    if (S.unlocked.has('docs') && S.docsT < 4) { cmd.docs(); return; }
    // 6. keep the layout: agents first, then checkers
    const plan = ['agent', 'agent', 'guard', 'unit', 'e2e', 'valid', 'linter', 'unit'].filter((t) => S.unlocked.has(t));
    const wanted = plan.slice(0, S.slotsOpen);
    for (let i = 0; i < wanted.length; i++) {
      const m = S.slots[i].mod;
      if (m && m.type !== wanted[i]) {
        const from = S.slots.findIndex((s, k) => k > i && s.mod && s.mod.type === wanted[i]);
        if (from >= 0) { cmd.swap(from, i); return; }
      }
      if (!m && sim.canInstall(i, wanted[i], true)) { cmd.install(i, wanted[i]); return; }
    }
    if (!S.slots.some((s) => s.mod && isCheap(s.mod.type))) {
      const free = S.slots.findIndex((s, i) => i < S.slotsOpen && !s.mod);
      if (free >= 0 && sim.canInstall(free, 'linter', true)) cmd.install(free, 'linter');
    }
  },
};
const isCheap = (t) => t === 'linter';

// data sanity
for (const p of PERKS) assert.ok(p.id && p.name && p.desc && p.max > 0);
for (const k of Object.keys(MODS)) assert.ok(MODS[k].name && MODS[k].desc && MODS[k].cost > 0);
for (const k of Object.keys(SAY)) assert.ok(SAY[k].length > 0);

const allFx = new Set();
const lazyRuns = [1, 2, 3, 4, 5].map((s) => runGame(s, lazy));
const goodRuns = [11, 12, 13, 14, 15, 16, 17, 18].map((s) => runGame(s, careful));
for (const r of [...lazyRuns, ...goodRuns]) for (const f of r.seenFx) allFx.add(f);

const fmt = (r) => `sprint ${r.sprint}, score ${r.score}, ${r.time}s, leaks ${r.stats.leaks}, caught ${r.stats.caught}, hotfix ${r.stats.hotfix}, dmg ${JSON.stringify(r.stats.dmg)}`;
console.log('lazy bot:');
lazyRuns.forEach((r) => console.log('  ' + fmt(r)));
console.log('careful bot:');
goodRuns.forEach((r) => console.log('  ' + fmt(r)));

for (const r of lazyRuns) {
  assert.ok(r.over, 'lazy bot loses');
  assert.ok(r.sprint <= 3, 'doing nothing loses fast');
}
const avg = goodRuns.reduce((a, r) => a + r.sprint, 0) / goodRuns.length;
console.log('careful bot average sprint:', avg.toFixed(1));
assert.ok(avg >= 5, 'a careful bot gets past sprint 5 on average');
for (const r of goodRuns) assert.ok(r.over, 'difficulty always wins in the end');

for (const need of ['place', 'deliver', 'bug', 'zap', 'rogue', 'fix', 'junior', 'meetingStart', 'meetingEnd', 'boss', 'sprint', 'perk', 'over', 'docs', 'say']) {
  assert.ok(allFx.has(need), 'event seen: ' + need);
}
console.log('ok');
