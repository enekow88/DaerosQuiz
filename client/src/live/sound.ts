// Presenter sound effects and lobby music, synthesised with Web Audio (no
// audio files to ship or license). Browsers only allow audio after a user
// gesture, so the presenter calls unlockAudio() on the first click or key.
import { useSyncExternalStore } from 'react';
import { connectGraph, sample } from './soundtrack';

const KEY = 'daerosquiz.sound';

let enabled = (() => {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
})();
let ctx: AudioContext | null = null;
let master: GainNode | null = null;

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function audio(): AudioContext | null {
  if (!enabled) return null;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.6;
    master.connect(ctx.destination);
    ctx.onstatechange = notify;
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  return ctx;
}

connectGraph(() => {
  const c = audio();
  return c && master ? { ctx: c, master } : null;
});

/** Call from a click/keydown handler: creates or resumes the audio context. */
export const unlockAudio = () => void audio();

export function setSoundOn(on: boolean): void {
  enabled = on;
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    /* not remembered */
  }
  if (on) audio();
  else stopMusic();
  notify();
}

/** { on, blocked }: blocked = sound is on but the browser hasn't allowed audio yet. */
export function useSound(): { on: boolean; blocked: boolean } {
  const snap = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => `${enabled}|${!ctx || ctx.state !== 'running'}`,
  );
  const [on, blocked] = snap.split('|');
  return { on: on === 'true', blocked: on === 'true' && blocked === 'true' };
}

function note(freq: number, at: number, dur: number, { type = 'triangle', gain = 0.2 }: { type?: OscillatorType; gain?: number } = {}): void {
  const c = ctx!;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(gain, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(master!);
  o.start(at);
  o.stop(at + dur + 0.05);
}

/** A burst of noise through a filter (whose cutoff may sweep to `to`): drums, sizzles, splashes. */
function noise(at: number, dur: number, { gain = 0.2, type = 'lowpass', freq = 800, to }: { gain?: number; type?: BiquadFilterType; freq?: number; to?: number } = {}): void {
  const c = ctx!;
  const n = Math.ceil(c.sampleRate * dur);
  const buf = c.createBuffer(1, n, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(freq, at);
  if (to) f.frequency.exponentialRampToValueAtTime(to, at + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(f).connect(g).connect(master!);
  src.start(at);
  src.stop(at + dur + 0.05);
}

/** A tone sliding from one pitch to another. */
function glide(from: number, to: number, at: number, dur: number, gain = 0.15): void {
  const c = ctx!;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(from, at);
  o.frequency.exponentialRampToValueAtTime(to, at + dur);
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(master!);
  o.start(at);
  o.stop(at + dur + 0.05);
}

const play = (fn: (t: number) => void): void => {
  const c = audio();
  if (c && c.state === 'running') fn(c.currentTime + 0.01);
};

const C5 = 523.25, E5 = 659.25, G5 = 783.99, C6 = 1046.5;

export const sfx = {
  /** A player joined the lobby. */
  join: () => play((t) => {
    note(880, t, 0.08);
    note(1320, t + 0.06, 0.12);
  }),
  /** Question shown (reading time starts). */
  question: () => play((t) => {
    note(392, t, 0.25, { type: 'sine', gain: 0.18 });
    note(587.33, t + 0.1, 0.35, { type: 'sine', gain: 0.14 });
  }),
  /** A new question's bumper (recorded; else the question's chime). */
  bumper: () => {
    if (!sample('cortinilla', 0, 0.9)) sfx.question();
  },
  /** Answers unlocked. */
  open: () => play((t) => [C5, E5, G5, C6].forEach((f, i) => note(f, t + i * 0.06, 0.16, { type: 'square', gain: 0.06 }))),
  /** Last seconds of the timer; `last` = the final second. */
  tick: (last: boolean) => play((t) => note(last ? 1568 : 1046.5, t, 0.05, { type: 'sine', gain: 0.18 })),
  /** A bet opens: chips on the table (recorded only). */
  /** The booth's door kicked open (or shut behind him). */
  slam: () => void sample('portazo', 1.2),
  /** The signal hijacked. */
  staticNoise: () => void sample('estatica', 0.9),
  /** A break: ice, a pour, a toast. */
  drinks: () => void sample('hielo'),
  chips: () => void sample('fichas', 0.3),
  /** A duel's VS: the ring's bell. */
  bell: () => void sample('campana'),
  /** A duel won. */
  knockout: () => void (sample('ko') && sample('ovacion', 1)),
  /** Someone fell: the stands. */
  groan: () => void sample('uy', 1.4),
  /** Nobody got it right. */
  whistles: () => void sample('pitada', 0.5),
  /** The champion's shout, after the fanfare. */
  irrintzi: () => void sample('irrintzi', 2.5),
  /** Answer revealed. */
  reveal: () => play((t) => {
    note(E5, t, 0.7, { type: 'sine', gain: 0.25 });
    note(987.77, t, 0.9, { type: 'sine', gain: 0.14 });
    note(1318.5, t + 0.08, 1.0, { type: 'sine', gain: 0.1 });
  }),
  /** Leaderboard slides in. */
  leaderboard: () => play((t) => [392, 440, 493.88, C5, 587.33, E5].forEach((f, i) => note(f, t + i * 0.05, 0.12, { gain: 0.12 }))),
  /** Someone buzzed in (Buzz in). */
  buzz: () => play((t) => {
    note(220, t, 0.35, { type: 'square', gain: 0.1 });
    note(330, t, 0.35, { type: 'square', gain: 0.06 });
  }),
  /** A buzzed answer was wrong: the question goes on. */
  wrong: () => play((t) => {
    note(311.13, t, 0.18, { type: 'sawtooth', gain: 0.07 });
    note(233.08, t + 0.16, 0.3, { type: 'sawtooth', gain: 0.07 });
  }),
  /** Last one standing: the drum roll before we see who lost a life (~1.5 s, getting louder, then a hit). */
  drumroll: () => play((t) => {
    for (let i = 0; i < 27; i++) noise(t + i * 0.055, 0.05, { type: 'bandpass', freq: 240, gain: 0.08 + i * 0.008 });
    noise(t + 1.5, 0.4, { type: 'lowpass', freq: 400, gain: 0.5 });
    note(98, t + 1.5, 0.4, { type: 'sine', gain: 0.3 });
  }),
  /** A life lost: a step closer to the lava (a hiss of steam). */
  sizzle: () => play((t) => noise(t, 0.6, { type: 'highpass', freq: 2500, gain: 0.14 })),
  /** Into the lava. */
  splash: () => sample('caida') || play((t) => {
    noise(t, 0.8, { type: 'lowpass', freq: 2200, to: 180, gain: 0.45 });
    glide(300, 70, t, 0.6, 0.25);
  }),
  /** Everyone wrong, nobody falls: phew. */
  phew: () => play((t) => glide(700, 260, t, 0.7, 0.12)),
  /** Winner revealed on the podium. */
  fanfare: () => (sample('cohete') && sample('ovacion', 1.2)) || play((t) => {
    [392, C5, E5].forEach((f, i) => note(f, t + i * 0.12, 0.14, { type: 'square', gain: 0.07 }));
    [C5, E5, G5, C6].forEach((f) => note(f, t + 0.4, 1.4, { gain: 0.1 }));
  }),
};

// ---- lobby music: a soft arpeggio over C – Am – F – G, scheduled ahead in small chunks.
const CHORDS = [
  [261.63, 329.63, 392.0],
  [220.0, 261.63, 329.63],
  [174.61, 220.0, 261.63],
  [196.0, 246.94, 293.66],
];
const ARP = [0, 1, 2, 1, 0, 1, 2, 1];
const EIGHTH = 60 / 112 / 2;
let musicTimer: number | null = null;
let nextAt = 0;
let step = 0;

function scheduleMusic(): void {
  const c = ctx;
  if (!c || !enabled) return stopMusic();
  if (c.state !== 'running') {
    nextAt = c.currentTime + 0.1;
    return;
  }
  while (nextAt < c.currentTime + 0.3) {
    const chord = CHORDS[Math.floor(step / 8) % CHORDS.length];
    const i = step % 8;
    note(chord[ARP[i]] * 2, nextAt, 0.3, { type: 'sine', gain: 0.035 });
    if (i % 4 === 0) note(chord[0] / 2, nextAt, 0.6, { gain: 0.06 });
    nextAt += EIGHTH;
    step++;
  }
}

export function startMusic(): void {
  if (musicTimer !== null) return;
  const c = audio();
  if (!c) return;
  nextAt = c.currentTime + 0.1;
  step = 0;
  musicTimer = window.setInterval(scheduleMusic, 100);
}

export function stopMusic(): void {
  if (musicTimer !== null) clearInterval(musicTimer);
  musicTimer = null;
}

/** Lower the effects and music while the radio broadcast talks (the lunch game's Booth). */
/** Music and effects under the radio: down (true), a little down under talk over a question ('soft'), or back. */
export function setDuck(on: boolean | 'soft'): void {
  if (!ctx || !master) return;
  master.gain.cancelScheduledValues(ctx.currentTime);
  master.gain.setTargetAtTime(on === 'soft' ? 0.3 : on ? 0.15 : 0.6, ctx.currentTime, 0.15);
}
