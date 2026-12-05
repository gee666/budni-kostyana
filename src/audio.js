// «Будни Костяна»: all audio is synthesized with the Web Audio API (no files).
// Public API: `audio` (see bottom). `_dev` exposes the synthesis helpers so they
// can render into any BaseAudioContext (e.g. OfflineAudioContext for tests).
// Nothing here touches window/AudioContext at import time.

const OUT_GAIN = 0.8;
const MUSIC_GAIN = 0.35;
const SFX_GAIN = 2.0; // sfx voices are written at modest levels; this lifts them above the music
const LOOKAHEAD = 0.1; // seconds scheduled ahead of ctx.currentTime
const TICK_MS = 25;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const rnd = (a, b) => a + Math.random() * (b - a);

// ---------------------------------------------------------------- caches per context
const waveCache = new WeakMap();
function pulseWave(c, duty) {
  let m = waveCache.get(c);
  if (!m) { m = new Map(); waveCache.set(c, m); }
  let w = m.get(duty);
  if (!w) {
    const N = 48, re = new Float32Array(N), im = new Float32Array(N);
    for (let n = 1; n < N; n++) {
      re[n] = Math.sin(2 * Math.PI * n * duty) / (Math.PI * n);
      im[n] = (1 - Math.cos(2 * Math.PI * n * duty)) / (Math.PI * n);
    }
    w = c.createPeriodicWave(re, im);
    m.set(duty, w);
  }
  return w;
}

const noiseCache = new WeakMap();
function noiseBuf(c) {
  let b = noiseCache.get(c);
  if (!b) {
    const len = (c.sampleRate * 2) | 0;
    b = c.createBuffer(1, len, c.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    noiseCache.set(c, b);
  }
  return b;
}

// ---------------------------------------------------------------- voice primitives
// kind: 'exp' percussive decay | 'lin' linear decay | 'hold' sustain then release
//       'pluck' decays to 35% then releases | 'swell' reverse envelope
function env(p, t, a, v, dur, kind = 'exp', rel) {
  const end = t + dur;
  if (kind === 'swell') {
    p.setValueAtTime(0.0001, t);
    p.exponentialRampToValueAtTime(v, t + dur * 0.9);
    p.linearRampToValueAtTime(0, end);
    return;
  }
  a = Math.min(a, dur * 0.5);
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(v, t + a);
  if (kind === 'exp') {
    p.exponentialRampToValueAtTime(0.0001, end);
  } else if (kind === 'lin') {
    p.linearRampToValueAtTime(0, end);
  } else {
    const r = Math.min(rel ?? 0.04, dur * 0.4);
    const hs = Math.max(t + a + 0.001, end - r);
    if (kind === 'pluck') p.exponentialRampToValueAtTime(v * 0.35, hs);
    else p.setValueAtTime(v, hs);
    p.linearRampToValueAtTime(0, end);
  }
}

function filt(c, o, t, dur, nodes) {
  const f = c.createBiquadFilter();
  f.type = o.filter;
  f.Q.value = o.Q ?? 0.7;
  f.frequency.setValueAtTime(o.ff, t);
  if (o.ff2) f.frequency.exponentialRampToValueAtTime(o.ff2, t + (o.fslide ?? dur));
  if (o.ffr) for (const [dt, v] of o.ffr) f.frequency.linearRampToValueAtTime(v, t + dt);
  nodes.push(f);
  return f;
}

// Oscillator voice. type: OscillatorType or a number = pulse duty cycle.
function tone(c, d, o) {
  const t = o.t, dur = o.dur, end = t + dur;
  const osc = c.createOscillator();
  const type = o.type ?? 'square';
  if (typeof type === 'number') osc.setPeriodicWave(pulseWave(c, type));
  else osc.type = type;
  const fq = osc.frequency;
  fq.setValueAtTime(o.f, t);
  if (o.f2) {
    const se = t + Math.min(o.slide ?? dur, dur);
    if (o.lin) fq.linearRampToValueAtTime(o.f2, se);
    else fq.exponentialRampToValueAtTime(o.f2, se);
  }
  if (o.fr) for (const [dt, f] of o.fr) fq.linearRampToValueAtTime(f, t + dt);
  if (o.steps) for (const [dt, f] of o.steps) fq.setValueAtTime(f, t + dt);
  if (o.detune) osc.detune.value = o.detune;

  const g = c.createGain();
  env(g.gain, t, o.a ?? 0.004, o.vol ?? 0.2, dur, o.env, o.rel);
  const nodes = [osc, g];
  let head = osc;
  if (o.filter) { const f = filt(c, o, t, dur, nodes); head.connect(f); head = f; }
  if (o.am) { // square tremolo, robotic stutter
    const ag = c.createGain(), al = c.createOscillator(), ad = c.createGain();
    ag.gain.value = 0.5; ad.gain.value = 0.5;
    al.type = 'square'; al.frequency.value = o.am;
    al.connect(ad); ad.connect(ag.gain);
    al.start(t); al.stop(end + 0.03);
    head.connect(ag); head = ag;
    nodes.push(ag, al, ad);
  }
  head.connect(g);
  g.connect(d);
  if (o.vib) {
    const l = c.createOscillator(), lg = c.createGain();
    l.frequency.value = o.vib;
    lg.gain.value = o.vibD ?? 15; // cents
    l.connect(lg); lg.connect(osc.detune);
    l.start(t + Math.min(o.vibDelay ?? 0, dur * 0.8));
    l.stop(end + 0.03);
    nodes.push(l, lg);
  }
  osc.start(t);
  osc.stop(end + 0.03);
  osc.onended = () => { for (const n of nodes) n.disconnect(); };
  return end;
}

// Filtered white noise voice.
function noise(c, d, o) {
  const t = o.t, dur = o.dur, end = t + dur;
  const s = c.createBufferSource();
  s.buffer = noiseBuf(c);
  s.loop = true;
  const g = c.createGain();
  env(g.gain, t, o.a ?? 0.002, o.vol ?? 0.2, dur, o.env, o.rel);
  const nodes = [s, g];
  let head = s;
  if (o.filter) { const f = filt(c, o, t, dur, nodes); head.connect(f); head = f; }
  head.connect(g);
  g.connect(d);
  s.start(t, Math.random() * 1.5);
  s.stop(end + 0.03);
  s.onended = () => { for (const n of nodes) n.disconnect(); };
  return end;
}

function bell(c, d, t, f, vol, dur) {
  tone(c, d, { t, f, dur, type: 'sine', vol, a: 0.002 });
  tone(c, d, { t, f: f * 2.76, dur: dur * 0.45, type: 'sine', vol: vol * 0.3, a: 0.002 });
  tone(c, d, { t, f: f * 5.4, dur: dur * 0.2, type: 'sine', vol: vol * 0.12, a: 0.002 });
}

function brass(c, d, t, f, dur, vol) {
  const o = { t, dur, vol, env: 'hold', rel: 0.08, a: 0.02, filter: 'lowpass', Q: 2,
    ff: 200, ffr: [[0.05, 1800], [Math.min(0.2, dur * 0.6), 600]] };
  tone(c, d, { ...o, f, type: 'sawtooth' });
  tone(c, d, { ...o, f: f * 1.007, type: 'sawtooth' });
  tone(c, d, { ...o, f: f / 2, type: 0.5, vol: vol * 0.6 });
}

// ---------------------------------------------------------------- sound effects
// Each fn(c, dest, t, pitchMul) schedules voices and returns duration in seconds.
const SFX = {
  click(c, d, t, p) {
    tone(c, d, { t, f: 2200 * p, f2: 1400 * p, dur: 0.035, type: 0.25, vol: 0.14, a: 0.001 });
    return 0.035;
  },
  select(c, d, t, p) {
    tone(c, d, { t, f: 660 * p, dur: 0.06, type: 0.25, vol: 0.15, env: 'hold', rel: 0.02 });
    tone(c, d, { t: t + 0.055, f: 990 * p, dur: 0.08, type: 0.25, vol: 0.15 });
    return 0.135;
  },
  deny(c, d, t, p) {
    for (let i = 0; i < 2; i++) {
      const o = { t: t + i * 0.11, dur: 0.09, type: 'sawtooth', vol: 0.13, env: 'hold', rel: 0.02, filter: 'lowpass', ff: 650 };
      tone(c, d, { ...o, f: 98 * p });
      tone(c, d, { ...o, f: 103.5 * p });
    }
    return 0.2;
  },
  place(c, d, t, p) {
    noise(c, d, { t, dur: 0.07, vol: 0.35, filter: 'lowpass', ff: 700, a: 0.001 });
    tone(c, d, { t, f: 220 * p, f2: 70 * p, dur: 0.09, type: 'triangle', vol: 0.4, a: 0.001 });
    tone(c, d, { t: t + 0.07, f: 520 * p, f2: 1040 * p, slide: 0.06, dur: 0.09, type: 0.25, vol: 0.11 });
    return 0.16;
  },
  remove(c, d, t, p) {
    tone(c, d, { t, f: 900 * p, f2: 300 * p, dur: 0.16, type: 0.25, vol: 0.2 });
    return 0.16;
  },
  swap(c, d, t, p) {
    noise(c, d, { t, dur: 0.16, vol: 0.2, filter: 'bandpass', ff: 400 * p, ff2: 3500 * p, Q: 1.5, env: 'lin', a: 0.08 });
    tone(c, d, { t: t + 0.15, f: 1800 * p, f2: 1200 * p, dur: 0.03, type: 0.25, vol: 0.11, a: 0.001 });
    return 0.18;
  },
  deliver(c, d, t, p) {
    tone(c, d, { t, f: 988 * p, dur: 0.06, type: 0.5, vol: 0.14, env: 'hold', rel: 0.01 });
    tone(c, d, { t: t + 0.06, f: 1319 * p, dur: 0.24, type: 0.5, vol: 0.14 });
    return 0.3;
  },
  combo(c, d, t, p) {
    const n = [523, 659, 784, 1047];
    n.forEach((f, i) => tone(c, d, { t: t + i * 0.045, f: f * p, dur: i === 3 ? 0.2 : 0.06, type: 0.25, vol: 0.1,
      env: i === 3 ? 'exp' : 'hold', rel: 0.015 }));
    tone(c, d, { t: t + 0.135, f: 523 * p, dur: 0.2, type: 'triangle', vol: 0.15 });
    return 0.34;
  },
  zap(c, d, t, p) {
    tone(c, d, { t, f: 1800 * p, f2: 180 * p, dur: 0.14, type: 'square', vol: 0.15, a: 0.001 });
    tone(c, d, { t, f: 1830 * p, f2: 190 * p, dur: 0.14, type: 'sawtooth', vol: 0.1, a: 0.001, filter: 'lowpass', ff: 4000 });
    return 0.14;
  },
  caught(c, d, t, p) {
    tone(c, d, { t, f: 250 * p, f2: 900 * p, dur: 0.06, type: 'sine', vol: 0.3, a: 0.001 });
    noise(c, d, { t, dur: 0.04, vol: 0.1, filter: 'highpass', ff: 3000 });
    [2093, 2637, 3136].forEach((f, i) =>
      tone(c, d, { t: t + 0.05 + i * 0.05, f: f * p, dur: 0.1, type: 'triangle', vol: 0.09, a: 0.002 }));
    return 0.25;
  },
  bug(c, d, t, p) {
    tone(c, d, { t, f: 900 * p, f2: 2000 * p, dur: 0.05, type: 0.125, vol: 0.09, a: 0.002, env: 'hold', rel: 0.01 });
    tone(c, d, { t: t + 0.06, f: 2200 * p, f2: 1100 * p, dur: 0.08, type: 0.125, vol: 0.09, vib: 40, vibD: 200 });
    return 0.14;
  },
  hallu(c, d, t, p) {
    tone(c, d, { t, f: 520 * p, dur: 0.42, type: 'triangle', vol: 0.15, env: 'hold', rel: 0.1, vib: 9, vibD: 350 });
    const steps = [];
    for (let i = 1; i < 8; i++) steps.push([i * 0.05, rnd(600, 1800) * p]);
    tone(c, d, { t, f: 1200 * p, steps, dur: 0.4, type: 0.125, vol: 0.045, env: 'hold', rel: 0.08 });
    return 0.42;
  },
  rogue(c, d, t, p) {
    const o = { t, dur: 0.62, env: 'hold', rel: 0.12, am: 14 };
    tone(c, d, { ...o, f: 900 * p, f2: 160 * p, type: 'sawtooth', vol: 0.13, filter: 'lowpass', ff: 2600, ff2: 900 });
    tone(c, d, { ...o, f: 931 * p, f2: 166 * p, type: 'square', vol: 0.06 });
    return 0.62;
  },
  fix(c, d, t, p) {
    [523, 659, 784, 1047].forEach((f, i) => {
      const dur = i === 3 ? 0.26 : 0.14;
      tone(c, d, { t: t + i * 0.06, f: f * p, dur, type: 'triangle', vol: 0.2 });
      tone(c, d, { t: t + i * 0.06, f: f * p, dur, type: 0.25, vol: 0.04 });
    });
    return 0.44;
  },
  hotfix(c, d, t, p) {
    noise(c, d, { t, dur: 0.09, vol: 0.45, filter: 'lowpass', ff: 3000, ff2: 400, a: 0.001 });
    tone(c, d, { t, f: 180 * p, f2: 45 * p, dur: 0.14, type: 'sine', vol: 0.5, a: 0.001 });
    noise(c, d, { t: t + 0.05, dur: 0.16, vol: 0.22, filter: 'bandpass', ff: 1200 * p, ff2: 250 * p, Q: 4, env: 'lin', a: 0.02 });
    tone(c, d, { t: t + 0.05, f: 420 * p, f2: 160 * p, dur: 0.14, type: 'triangle', vol: 0.12, vib: 30, vibD: 150 });
    return 0.21;
  },
  damage(c, d, t, p) {
    noise(c, d, { t, dur: 0.7, vol: 0.5, filter: 'lowpass', ff: 1800, ff2: 80, a: 0.002 });
    tone(c, d, { t, f: 110 * p, f2: 28 * p, dur: 0.5, type: 'sine', vol: 0.45, a: 0.002 });
    tone(c, d, { t, f: 70 * p, f2: 30 * p, dur: 0.3, type: 'square', vol: 0.08, filter: 'lowpass', ff: 600 });
    return 0.7;
  },
  alarm(c, d, t, p) {
    const o = { t, f: 620 * p, fr: [[0.15, 1150 * p], [0.3, 620 * p]], dur: 0.32, env: 'hold', rel: 0.05 };
    tone(c, d, { ...o, type: 0.5, vol: 0.07 });
    tone(c, d, { ...o, type: 'triangle', vol: 0.14 });
    return 0.32;
  },
  junior(c, d, t, p) {
    const a = { t, f: 540 * p, fr: [[0.03, 587 * p]], dur: 0.14, env: 'hold', rel: 0.03 };
    const b = { t: t + 0.18, f: 440 * p, fr: [[0.04, 392 * p], [0.22, 370 * p]], dur: 0.22, env: 'hold', rel: 0.05, vib: 6, vibD: 30 };
    for (const o of [a, b]) {
      tone(c, d, { ...o, type: 0.25, vol: 0.1 });
      tone(c, d, { ...o, f: o.f / 2, fr: o.fr.map(([dt, f]) => [dt, f / 2]), type: 'triangle', vol: 0.15 });
    }
    return 0.4;
  },
  mischief(c, d, t, p) {
    const o = { t, f: 1700 * p, f2: 350 * p, slide: 0.5, dur: 0.55, env: 'hold', rel: 0.06, vib: 7, vibD: 40 };
    tone(c, d, { ...o, type: 'sine', vol: 0.2 });
    tone(c, d, { ...o, type: 'triangle', vol: 0.05 });
    noise(c, d, { t, dur: 0.5, vol: 0.05, filter: 'bandpass', ff: 1700 * p, ff2: 350 * p, Q: 8, env: 'hold', a: 0.02 });
    return 0.55;
  },
  shoo(c, d, t, p) {
    tone(c, d, { t, f: 350 * p, f2: 1500 * p, dur: 0.17, type: 'sine', vol: 0.2, env: 'hold', rel: 0.04, vib: 12, vibD: 30 });
    tone(c, d, { t: t + 0.16, f: 1800 * p, dur: 0.04, type: 0.25, vol: 0.07 });
    return 0.2;
  },
  docs(c, d, t, p) {
    noise(c, d, { t, dur: 0.07, vol: 0.15, filter: 'bandpass', ff: 2500, ff2: 5000, Q: 1, env: 'lin', a: 0.03 });
    noise(c, d, { t: t + 0.06, dur: 0.06, vol: 0.12, filter: 'bandpass', ff: 3000, ff2: 6000, Q: 1, env: 'lin', a: 0.02 });
    bell(c, d, t + 0.12, 1568 * p, 0.14, 0.5);
    return 0.62;
  },
  boss(c, d, t, p) {
    brass(c, d, t, 146.8 * p, 0.24, 0.13);       // D3
    brass(c, d, t + 0.28, 138.6 * p, 0.5, 0.13); // C#3
    return 0.78;
  },
  budget(c, d, t, p) {
    noise(c, d, { t, dur: 0.18, vol: 0.12, filter: 'highpass', ff: 4000, env: 'swell' });
    [1319, 1175, 988].forEach((f, i) =>
      tone(c, d, { t: t + 0.2 + i * 0.09, f: f * p, dur: 0.08, type: 0.5, vol: 0.09, env: 'hold', rel: 0.02 }));
    tone(c, d, { t: t + 0.47, f: 784 * p, f2: 600 * p, dur: 0.3, type: 0.5, vol: 0.09, vib: 8, vibD: 30 });
    return 0.77;
  },
  meetingStart(c, d, t, p) {
    bell(c, d, t, 1047 * p, 0.15, 0.55);
    bell(c, d, t + 0.3, 831 * p, 0.15, 0.8);
    return 1.1;
  },
  meetingEnd(c, d, t, p) {
    [[523, 0], [659, 0.09], [784, 0.18], [1047, 0.27]].forEach(([f, dt], i) =>
      tone(c, d, { t: t + dt, f: f * p, dur: i === 3 ? 0.36 : 0.08, type: 0.25, vol: 0.1, env: 'hold', rel: i === 3 ? 0.12 : 0.02 }));
    tone(c, d, { t: t + 0.27, f: 262 * p, dur: 0.36, type: 'triangle', vol: 0.2, env: 'hold', rel: 0.12 });
    return 0.63;
  },
  nod(c, d, t, p) {
    tone(c, d, { t, f: 520 * p, f2: 470 * p, dur: 0.05, type: 'sine', vol: 0.06, a: 0.003 });
    return 0.05;
  },
  sprint(c, d, t, p) {
    [[784, 659, 0, 0.08], [784, 659, 0.1, 0.08], [1047, 784, 0.2, 0.36]].forEach(([f, h, dt, dur]) => {
      tone(c, d, { t: t + dt, f: f * p, dur, type: 0.25, vol: 0.1, env: 'hold', rel: dur > 0.1 ? 0.12 : 0.02, vib: dur > 0.1 ? 6 : 0, vibD: 20, vibDelay: 0.1 });
      tone(c, d, { t: t + dt, f: h * p, dur, type: 'triangle', vol: 0.14, env: 'hold', rel: dur > 0.1 ? 0.12 : 0.02 });
    });
    return 0.56;
  },
  perk(c, d, t, p) {
    [523, 587, 659, 784, 880, 1047, 1175, 1319, 1568, 1760].forEach((f, i) =>
      tone(c, d, { t: t + i * 0.03, f: f * p, dur: 0.06, type: 0.125, vol: 0.06 }));
    tone(c, d, { t, f: 300 * p, f2: 1200 * p, dur: 0.3, type: 'triangle', vol: 0.11, env: 'hold', rel: 0.08 });
    [2637, 3136, 3951].forEach((f, i) =>
      tone(c, d, { t: t + 0.32 + i * 0.06, f: f * p, dur: 0.1, type: 'sine', vol: 0.06, a: 0.002 }));
    return 0.54;
  },
  step(c, d, t, p) {
    noise(c, d, { t, dur: 0.035, vol: 0.08, filter: 'lowpass', ff: 500 * p, a: 0.001 });
    tone(c, d, { t, f: 110 * p, f2: 60 * p, dur: 0.03, type: 'sine', vol: 0.08, a: 0.001 });
    return 0.035;
  },
  type(c, d, t, p) {
    p *= 1 + rnd(-0.06, 0.06);
    noise(c, d, { t, dur: 0.02, vol: 0.07, filter: 'bandpass', ff: 3500 * p, Q: 2, a: 0.001 });
    tone(c, d, { t, f: 1700 * p, dur: 0.015, type: 0.25, vol: 0.02, a: 0.001 });
    return 0.02;
  },
  gameOver(c, d, t, p) {
    const mel = [[392, 131, 0, 0.2], [370, 123, 0.22, 0.2], [349, 117, 0.44, 0.2], [330, 110, 0.66, 0.6]];
    for (const [f, b, dt, dur] of mel) {
      const last = dur > 0.3;
      tone(c, d, { t: t + dt, f: f * p, dur, type: 0.5, vol: 0.1, env: 'hold', rel: last ? 0.2 : 0.03, vib: last ? 6 : 0, vibD: 25, vibDelay: 0.15 });
      tone(c, d, { t: t + dt, f: b * p, dur, type: 'triangle', vol: 0.2, env: 'hold', rel: last ? 0.2 : 0.03 });
    }
    tone(c, d, { t: t + 0.95, f: 400 * p, f2: 35 * p, dur: 0.6, type: 'sawtooth', vol: 0.1, filter: 'lowpass', ff: 2000, ff2: 100, env: 'lin', a: 0.01 });
    return 1.55;
  },
};
const SFX_NAMES = Object.keys(SFX);

// ---------------------------------------------------------------- music data
const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function nm(s) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(s);
  if (!m) throw new Error('audio: bad note ' + s);
  return 12 * (+m[3] + 1) + NOTE[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}
// 16 tokens per bar: note name starts a note, '-' holds it, '.' is a rest.
function parseBars(bars) {
  return bars.map((str) => {
    const tk = str.trim().split(/\s+/);
    if (tk.length !== 16) throw new Error('audio: bar needs 16 steps: ' + str);
    const ev = new Array(16).fill(null);
    for (let i = 0; i < 16; i++) {
      if (tk[i] === '.' || tk[i] === '-') continue;
      let len = 1;
      while (i + len < 16 && tk[i + len] === '-') len++;
      ev[i] = { m: nm(tk[i]), len };
    }
    return ev;
  });
}
const QUAL = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11] };
function chord(name) {
  const m = /^([A-G][#b]?)(.*)$/.exec(name);
  const pc = nm(m[1] + '4') % 12;
  const arp = 57 + ((pc - 9 + 12) % 12);
  const iv = QUAL[m[2]];
  return { bass: 40 + ((pc - 4 + 12) % 12), arp, tones: [...iv.map((i) => arp + i), arp + 12] };
}
const pat = (s) => [...s].map((ch) => ch === 'x');

// Main theme in A minor. A section: office hustle. B section: higher, held notes.
const THEME = parseBars([
  'A4 . C5 . E5 . A5 . G5 - E5 . C5 . D5 E5', // Am
  'F5 - - . E5 . C5 . A4 - - . C5 . D5 .',    // F
  'E5 . G5 . C6 . B5 . G5 - E5 . G5 . A5 .',  // C
  'B5 - - . A5 . G5 . D5 - - . G5 . B5 .',    // G
  'A4 . C5 . E5 . A5 . G5 - E5 . C5 . D5 E5', // Am
  'F5 - - . A5 . G5 F5 E5 - - . C5 . F5 .',   // F
  'D5 . F5 . A5 . D6 . C6 - A5 . F5 . A5 .',  // Dm
  'G#5 - - . F5 . E5 . D5 . B4 . G#4 . B4 .', // E
  'C6 - - - A5 - - - F5 . A5 . C6 . D6 .',    // F
  'D6 - - - B5 - - - G5 . B5 . D6 . E6 .',    // G
  'E6 - - - - - . . C6 . B5 . A5 . E5 .',     // Am
  'A5 . . A5 . . G5 . A5 . C6 . B5 . G5 .',   // Am
  'F5 - - - A5 - - - D6 . C6 . A5 . F5 .',    // Dm
  'G5 - - - B5 - - - D6 . E6 . F6 . D6 .',    // G
  'E6 - - - D6 - - - C6 - - - B5 - - -',      // E
  'G#5 . B5 . E6 . D6 . B5 . G#5 . E5 . . .', // E
]);
const THEME_CH = ['Am', 'F', 'C', 'G', 'Am', 'F', 'Dm', 'E', 'F', 'G', 'Am', 'Am', 'Dm', 'G', 'E', 'E'].map(chord);

const MEET_LEAD = parseBars([
  'E5 - - - - - - - D5 - - - - - - -',
  'C5 - - - - - - - . . . . . . . .',
  'F5 - - - - - - - E5 - - - D5 - - -',
  'D5 - - - - - - - - - - - . . . .',
  'E5 - - - G5 - - - E5 - - - D5 - - -',
  'C5 - - - - - - - A4 - - - . . . .',
  'A4 - - - C5 - - - F5 - - - E5 - - -',
  'D5 - - - - - - - - - - - . . . .',
]);
const MEET_CH = ['Cmaj7', 'Am7', 'Dm7', 'G7', 'Cmaj7', 'Am7', 'Dm7', 'G7'].map(chord);
const CLAVE = pat('x..x..x...x.x...');

const OVER_LEAD = parseBars([
  'E5 - - - - - D5 - C5 - - - - - - -',
  'A4 - - - - - C5 - B4 - - - A4 - - -',
  'F4 - - - A4 - - - D5 - - - C5 - B4 -',
  'G#4 - - - - - - - B4 - - - - - - -',
]);
const OVER_CH = ['Am', 'F', 'Dm', 'E'].map(chord);

const KICK = pat('x.......x.x.....');
const KICK_BUSY = pat('x..x....x.x..x..');
const SNARE = pat('....x.......x...');
const SNARE_FILL = pat('....x.....x.xxxx');

// ---------------------------------------------------------------- drum voices
function kick(c, d, t, vol) {
  tone(c, d, { t, f: 160, f2: 42, slide: 0.1, dur: 0.15, type: 'sine', vol, a: 0.002 });
  noise(c, d, { t, dur: 0.012, vol: vol * 0.25, filter: 'lowpass', ff: 3000 });
}
function snare(c, d, t, vol) {
  noise(c, d, { t, dur: 0.13, vol, filter: 'highpass', ff: 1200 });
  tone(c, d, { t, f: 200, f2: 140, dur: 0.06, type: 'triangle', vol: vol * 0.8, a: 0.001 });
}
function hat(c, d, t, vol, open) {
  noise(c, d, { t, dur: open ? 0.12 : 0.035, vol, filter: 'highpass', ff: 7000 });
}
function rim(c, d, t, vol) {
  tone(c, d, { t, f: 1100, dur: 0.03, type: 'triangle', vol, a: 0.001 });
  noise(c, d, { t, dur: 0.02, vol: vol * 0.5, filter: 'bandpass', ff: 2500, Q: 2 });
}

// ---------------------------------------------------------------- songs
// step(P, bar, s, t, sd): P = player (P.c, P.bus, P.L latched layers), s = 16th index.
const SONGS = {
  play: {
    bars: 16,
    level: 0.55,
    bpm: (st) => 112 + 48 * st.intensity,
    step(P, bar, s, t, sd) {
      const c = P.c, d = P.bus, I = P.L.i, ch = THEME_CH[bar], B = bar >= 8, fill = bar % 8 === 7;
      const ev = THEME[bar][s];
      if (ev) {
        const dur = ev.len * sd * 0.9;
        tone(c, d, { t, f: mtof(ev.m), dur, type: B ? 0.5 : 0.25, vol: 0.11, env: 'hold', rel: 0.03,
          vib: ev.len >= 4 ? 6 : 0, vibD: 18, vibDelay: sd * 2 });
        if (I >= 0.7) tone(c, d, { t: t + sd * 3, f: mtof(ev.m + 12), dur, type: 0.125, vol: 0.03, env: 'hold', rel: 0.03 });
      }
      if (s % 2 === 0) {
        let m = ch.bass;
        if (!B) m += s % 4 === 2 ? 12 : 0;
        else if (s === 12) m += 7;
        else if (s === 14) m += 12;
        tone(c, d, { t, f: mtof(m), dur: sd * 1.6, type: 'triangle', vol: 0.3, env: 'hold', rel: 0.02 });
      }
      if (s % 4 === 2) for (let i = 0; i < 3; i++)
        tone(c, d, { t, f: mtof(ch.tones[i]), dur: sd * 0.8, type: 0.5, vol: 0.022 });
      if (I >= 0.35) {
        const m = ch.tones[[0, 1, 2, 3][s % 4]] + 12;
        tone(c, d, { t, f: mtof(m), dur: sd * 0.8, type: 0.125, vol: 0.035 });
      }
      if ((I >= 0.7 ? KICK_BUSY : KICK)[s]) kick(c, d, t, 0.45);
      if ((fill ? SNARE_FILL : SNARE)[s]) snare(c, d, t, fill && s > 12 ? 0.16 : 0.22);
      if (I >= 0.35) hat(c, d, t, s % 2 ? 0.035 : 0.06, I >= 0.7 && s === 14);
      else if (s % 2 === 0) hat(c, d, t, 0.05);
      if (P.L.danger) {
        if (s % 4 === 0) tone(c, d, { t, f: 55, dur: sd * 2.2, type: 'sawtooth', vol: 0.18, env: 'hold', rel: 0.04, filter: 'lowpass', ff: 380 });
        if (s === 6 || s === 14) tone(c, d, { t, f: mtof(87), dur: sd * 1.5, type: 'triangle', vol: 0.05 });
      }
    },
  },
  title: {
    bars: 16,
    level: 0.75,
    bpm: () => 92,
    step(P, bar, s, t, sd) {
      const c = P.c, d = P.bus, ch = THEME_CH[bar];
      const ev = THEME[bar][s];
      if (ev) {
        const dur = ev.len * sd * 0.95;
        tone(c, d, { t, f: mtof(ev.m), dur, type: 'triangle', vol: 0.22, env: 'pluck', rel: 0.06,
          vib: ev.len >= 4 ? 5 : 0, vibD: 12, vibDelay: sd * 2 });
        tone(c, d, { t, f: mtof(ev.m), dur, type: 0.5, vol: 0.025, env: 'pluck', rel: 0.06 });
      }
      if (s === 0) tone(c, d, { t, f: mtof(ch.bass), dur: sd * 7, type: 'triangle', vol: 0.26, env: 'pluck', rel: 0.1 });
      if (s === 8) tone(c, d, { t, f: mtof(ch.bass + 7), dur: sd * 6, type: 'triangle', vol: 0.22, env: 'pluck', rel: 0.1 });
      if (s % 2 === 0) {
        const m = ch.tones[[0, 1, 2, 3, 2, 1, 0, 1][s / 2]];
        tone(c, d, { t, f: mtof(m), dur: sd * 1.5, type: 0.25, vol: 0.028 });
      }
      if (s === 0 || s === 10) kick(c, d, t, 0.25);
      if (s === 12) rim(c, d, t, 0.05);
      if (s % 4 === 2) hat(c, d, t, 0.025);
    },
  },
  meeting: {
    bars: 8,
    level: 0.8,
    bpm: () => 96,
    lowpass: 700,
    step(P, bar, s, t, sd) {
      const c = P.c, d = P.bus, ch = MEET_CH[bar];
      const ev = MEET_LEAD[bar][s];
      if (ev) tone(c, d, { t, f: mtof(ev.m), dur: ev.len * sd * 0.95, type: 'sine', vol: 0.16, a: 0.04,
        env: 'hold', rel: 0.08, vib: 5, vibD: 15, vibDelay: 0.15 });
      if (CLAVE[s]) {
        for (let i = 0; i < 4; i++) tone(c, d, { t, f: mtof(ch.tones[i]), dur: sd * 1.6, type: 'triangle', vol: 0.035, env: 'pluck', a: 0.005, rel: 0.03 });
        rim(c, d, t, 0.06);
      }
      const bassAt = { 0: [0, 5], 6: [7, 2], 8: [7, 5], 14: [0, 2] }[s];
      if (bassAt) tone(c, d, { t, f: mtof(ch.bass + bassAt[0]), dur: sd * bassAt[1], type: 'triangle', vol: 0.3, env: 'pluck', rel: 0.04 });
      noise(c, d, { t, dur: 0.03, vol: s % 4 === 2 ? 0.03 : 0.015, filter: 'highpass', ff: 5000 });
    },
  },
  over: {
    bars: 4,
    level: 0.8,
    bpm: () => 72,
    lowpass: 3000,
    step(P, bar, s, t, sd) {
      const c = P.c, d = P.bus, ch = OVER_CH[bar];
      const ev = OVER_LEAD[bar][s];
      if (ev) tone(c, d, { t, f: mtof(ev.m), dur: ev.len * sd * 0.95, type: 'triangle', vol: 0.2, env: 'hold', rel: 0.15,
        vib: 5, vibD: 15, vibDelay: sd * 3 });
      if (s === 0) tone(c, d, { t, f: mtof(ch.bass), dur: sd * 15, type: 'triangle', vol: 0.22, env: 'hold', rel: 0.3 });
      if (s % 2 === 0) {
        const m = ch.tones[[0, 1, 2, 3, 2, 1, 2, 1][s / 2]];
        tone(c, d, { t, f: mtof(m), dur: sd * 1.8, type: 0.5, vol: 0.022 });
      }
    },
  },
};
const MODES = Object.keys(SONGS);

// ---------------------------------------------------------------- player / scheduler
class Player {
  constructor(c, dest, mode, t0, st) {
    this.c = c;
    this.mode = mode;
    this.song = SONGS[mode];
    this.st = st;
    this.bus = c.createGain();
    this.bus.gain.value = this.song.level;
    this.nodes = [this.bus];
    let head = this.bus;
    if (this.song.lowpass) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = this.song.lowpass; f.Q.value = 0.8;
      this.bus.connect(f); head = f; this.nodes.push(f);
    }
    head.connect(dest);
    this.t = t0;      // time of the next unscheduled 16th
    this.n = 0;       // 16ths scheduled so far
    this.stopT = Infinity;
    this.endT = Infinity;
    this.bpm = this.song.bpm(st);
    this.L = { i: st.intensity, danger: st.danger };
  }
  get sd() { return 15 / this.bpm; }
  barStart() {
    const target = this.song.bpm(this.st);
    this.bpm = this.n === 0 ? target : this.bpm + clamp(target - this.bpm, -8, 8);
    this.L = { i: this.st.intensity, danger: this.st.danger };
  }
  tick(until, maxSteps = Infinity) {
    while (this.t < until && this.t < this.stopT - 1e-6 && maxSteps-- > 0) {
      const s = this.n % 16;
      const bar = Math.floor(this.n / 16) % this.song.bars;
      if (s === 0) this.barStart();
      const sd = this.sd;
      this.song.step(this, bar, s, this.t, sd);
      this.t += sd;
      this.n++;
    }
  }
  nextBeat() { return this.t + ((4 - (this.n % 4)) % 4) * this.sd; }
  stop(at, fade) {
    this.stopT = at;
    this.endT = at + fade;
    const g = this.bus.gain;
    g.cancelScheduledValues(at);
    g.setValueAtTime(this.song.level, at);
    g.linearRampToValueAtTime(0, at + fade);
  }
  dispose() { for (const n of this.nodes) n.disconnect(); }
}

function createGraph(c) {
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 10;
  comp.ratio.value = 4;
  comp.attack.value = 0.003;
  comp.release.value = 0.2;
  const out = c.createGain(); out.gain.value = OUT_GAIN;
  const music = c.createGain(); music.gain.value = MUSIC_GAIN;
  const sfx = c.createGain(); sfx.gain.value = SFX_GAIN;
  music.connect(comp);
  sfx.connect(comp);
  comp.connect(out);
  out.connect(c.destination);
  return { comp, out, music, sfx };
}

// Schedules one sfx into any BaseAudioContext. Returns { dur, nodes } (nodes = per-call output chain).
function playSfx(c, dest, name, t, opts = {}) {
  const fn = SFX[name];
  if (!fn) return null;
  const out = c.createGain();
  out.gain.value = clamp(opts.vol ?? 1, 0, 1);
  const nodes = [out];
  let tail = out;
  if (opts.pan && c.createStereoPanner) {
    const pn = c.createStereoPanner();
    pn.pan.value = clamp(opts.pan, -1, 1);
    out.connect(pn); tail = pn; nodes.push(pn);
  }
  tail.connect(dest);
  const p = clamp(opts.pitch ?? 1, 0.25, 4) * (opts.jitter === false ? 1 : 1 + rnd(-0.03, 0.03));
  return { dur: fn(c, out, t, p), nodes };
}

// Schedules `bars` bars of a mode into any BaseAudioContext (offline rendering). Returns seconds.
function scheduleMusic(c, dest, mode, t0, bars, state = { intensity: 0, danger: false }) {
  const p = new Player(c, dest, mode, t0, state);
  p.tick(Infinity, bars * 16);
  return p.t - t0;
}

// ---------------------------------------------------------------- engine state
let ctx = null, G = null, cur = null, wanted = null, timer = null;
let userSusp = false, resuming = false, _muted = null;
const st = { intensity: 0, danger: false };
const lastPlayed = new Map();
const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function loadMuted() {
  if (_muted === null) {
    _muted = false;
    try { if (typeof window !== 'undefined' && window.localStorage) _muted = window.localStorage.getItem('bk_muted') === '1'; } catch { /* ignore */ }
  }
  return _muted;
}

function doResume() {
  if (!ctx || ctx.state === 'running' || ctx.state === 'closed') return;
  resuming = true;
  ctx.resume().catch(() => {}).finally(() => { resuming = false; });
}

function retire(p) {
  const later = () => {
    if (ctx && ctx.currentTime < p.endT) setTimeout(later, 500);
    else p.dispose();
  };
  setTimeout(later, Math.max(0, (p.endT - ctx.currentTime) * 1000) + 3500);
}

function pump() {
  if (!ctx) return;
  if (!cur) { clearInterval(timer); timer = null; return; }
  if (ctx.state !== 'running') return;
  const now = ctx.currentTime;
  if (cur.t < now - 0.2) cur.t = now + 0.05; // fell behind (throttled tab): skip ahead
  const hidden = typeof document !== 'undefined' && document.hidden;
  cur.tick(now + (hidden ? 1.2 : LOOKAHEAD));
}

function applyMusic() {
  if (!ctx) return;
  const now = ctx.currentTime;
  let at = now + 0.06;
  if (cur) {
    if (wanted) { at = Math.max(cur.nextBeat(), now + 0.03); cur.stop(at, 0.25); }
    else cur.stop(now + 0.01, 0.35);
    retire(cur);
    cur = null;
  }
  if (wanted) {
    cur = new Player(ctx, G.music, wanted, at, st);
    cur.tick(now + LOOKAHEAD);
    if (!timer) timer = setInterval(pump, TICK_MS);
  }
}

export const audio = {
  init() {
    if (typeof window === 'undefined') return;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { ctx = new AC({ latencyHint: 'interactive' }); } catch { ctx = null; return; }
      G = createGraph(ctx);
      G.out.gain.value = loadMuted() ? 0 : OUT_GAIN;
    }
    if (!userSusp) doResume();
    if (wanted && !cur) applyMusic();
  },
  setMuted(b) {
    _muted = !!b;
    try { if (typeof window !== 'undefined' && window.localStorage) window.localStorage.setItem('bk_muted', _muted ? '1' : '0'); } catch { /* ignore */ }
    if (G) G.out.gain.setTargetAtTime(_muted ? 0 : OUT_GAIN, ctx.currentTime, 0.02);
  },
  get muted() { return loadMuted(); },
  sfx(name, opts) {
    if (!ctx || !SFX[name] || loadMuted() || userSusp) return;
    if (ctx.state !== 'running' && !resuming) return;
    const ms = nowMs();
    if (ms - (lastPlayed.get(name) ?? -1e9) < 30) return;
    lastPlayed.set(name, ms);
    const r = playSfx(ctx, G.sfx, name, ctx.currentTime + 0.005, opts || {});
    setTimeout(() => { for (const n of r.nodes) n.disconnect(); }, (r.dur + 0.5) * 1000);
  },
  music(mode) {
    mode = mode || null;
    if (mode && !SONGS[mode]) return;
    if (mode === wanted) return;
    wanted = mode;
    applyMusic();
  },
  setIntensity(x) { st.intensity = clamp(+x || 0, 0, 1); },
  setDanger(b) { st.danger = !!b; },
  suspend() {
    if (!ctx) return;
    userSusp = true;
    ctx.suspend().catch(() => {});
  },
  resume() {
    if (!ctx) return;
    userSusp = false;
    doResume();
  },
};

// Internal helpers for tests/tools; synthesis works with any BaseAudioContext.
export const _dev = { createGraph, playSfx, scheduleMusic, SFX_NAMES, MODES };

export default audio;
