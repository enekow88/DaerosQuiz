// The lunch game's recorded music and effects (made by tools/comida/narrador/sonidos.py), next to the radio
// takes in the avatar pack's folder. Without them everything falls back to the synthesised sounds (sound.ts).
// Three separate paths: music and effects go through sound.ts's master (lowered while the radio talks);
// the stadium behind the commentators has its own, so it neither lowers them nor is lowered by them.
import { useSyncExternalStore } from 'react';
import type { Track } from './broadcast';

const FILES = [
  'estadio', 'estadiovivo', 'mussala', 'muspensar', 'musapuesta', 'musduelo', 'muslava', 'muspodio',
  'fichas', 'campana', 'ko', 'ovacion', 'uy', 'pitada', 'caida', 'cohete', 'irrintzi', 'musdescanso', 'hielo', 'portazo', 'estatica', 'cortinilla',
] as const;
export type Sample = (typeof FILES)[number];
type Graph = { ctx: AudioContext; master: GainNode };

const LEVEL: Record<Track, number> = { sala: 1.2, pensar: 0.6, apuesta: 1.3, duelo: 1.3, lava: 1.3, podio: 1.4, descanso: 1.2 };
const CROWD = 0.5;
const FADE = 0.8;

const buffers = new Map<Sample, AudioBuffer>();
let loadedFrom = '';
let version = 0;
const listeners = new Set<() => void>();
let graph: () => Graph | null = () => null;
/** sound.ts hands over its context (it owns it). */
export const connectGraph = (fn: () => Graph | null) => void (graph = fn);

/** Fetch and decode them once per game folder; the first one missing = this game has none. */
export async function loadSamples(base: string): Promise<void> {
  const g = graph();
  if (!g || loadedFrom === base) return;
  loadedFrom = base;
  for (const name of FILES) {
    for (let k = 0; k < 4; k++) {
      try {
        const r = await fetch(`${base}son-${name}.mp3`, { credentials: 'same-origin', signal: AbortSignal.timeout(20_000) });
        if (!r.ok && r.status < 500) {
          if (name === FILES[0]) return;
          break;
        }
        if (!r.ok) throw new Error(String(r.status));
        buffers.set(name, await g.ctx.decodeAudioData(await r.arrayBuffer()));
        version++;
        listeners.forEach((l) => l());
        break;
      } catch {
        // Again in a moment; without it that one stays synthesised (or silent).
        await new Promise((ok) => setTimeout(ok, 1500 * (k + 1)));
      }
    }
  }
}

/** Changes as samples arrive (music that was waiting for its file starts then). */
export const useSamples = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );

/** Play an effect `delay` s from now. False: not there (or no audio yet), use the synthesised one. */
export function sample(name: Sample, delay = 0, gain = 1): boolean {
  const g = graph();
  const buffer = buffers.get(name);
  if (!g || !buffer || g.ctx.state !== 'running') return false;
  const src = g.ctx.createBufferSource();
  const v = g.ctx.createGain();
  src.buffer = buffer;
  v.gain.value = gain;
  src.connect(v).connect(g.master);
  src.start(g.ctx.currentTime + delay);
  return true;
}

/** A looping sound that fades in, out and from one file to another. */
function looper(out: (g: Graph) => AudioNode) {
  let now: { name: Sample; src: AudioBufferSourceNode; v: GainNode } | null = null;
  return (name: Sample | null, level: number): boolean => {
    const g = graph();
    const buffer = name && buffers.get(name);
    const t = g?.ctx.currentTime ?? 0;
    if (now && now.name === name) {
      now.v.gain.setTargetAtTime(level, t, FADE / 3);
      return true;
    }
    if (now) {
      now.v.gain.setTargetAtTime(0, t, FADE / 3);
      now.src.stop(t + FADE * 2);
      now = null;
    }
    if (!g || !name || !buffer) return false;
    const src = g.ctx.createBufferSource();
    const v = g.ctx.createGain();
    src.buffer = buffer;
    src.loop = true;
    v.gain.value = 0;
    v.gain.setTargetAtTime(level, t, FADE / 3);
    src.connect(v).connect(out(g));
    src.start();
    now = { name, src, v };
    return true;
  };
}

const music = looper((g) => g.master);
const stadium = looper((g) => g.ctx.destination);

/** The music of this moment (null: none). False: its file isn't there. */
export const setTrack = (t: Track | null): boolean => music(t && `mus${t}`, t ? LEVEL[t] : 0);

/** The stadium behind the commentators: 'soft' under a question; `hot` = the crowd singing. */
export const setStadium = (on: boolean | 'soft', hot = false): void =>
  void stadium(on ? (hot && buffers.has('estadiovivo') ? 'estadiovivo' : 'estadio') : null, on === 'soft' ? CROWD * 0.6 : CROWD);
