import { useEffect, useState } from 'react';
import type { DuelInfo } from '../../../shared/protocol';
import { ACK_TIMEOUT_MS, socket } from '../socket';

// The lunch game's drawn avatars: the drawing code is public (client/public/avatars), the pack
// (faces, outfits) comes from the server only to the screens of a game that has one.

export interface ArcadeTexts {
  title: string;
  best: string;
  bet: string;
  betSub: string;
  steal: string;
  stealSub: string;
  rules: string;
  cheers: string[];
}
export interface Arcade {
  update(d: DuelInfo, t: ArcadeTexts): void;
  destroy(): void;
}
/** The broadcast booth (Fabio and Luciana): who is talking now ('F' | 'L'), or nobody. */
export interface Booth {
  habla(quien: 'F' | 'L' | 'I' | null): void; /** Whoever barges in (`_intruso` in the pack). */ intruso?(inside: boolean, from?: 'techo'): void;
  /** How open the mouth of whoever talks is, 0 to 1. null: it just flaps. */
  boca?(open: number | null): void;
  /** A break: they smoke and drink, sure they're off the air. `cue`: a step of the kiss ('acerca', 'beso'…) or
   *  'pillados', they've just found out. `nth`: which break it is, each one further gone. */
  descanso?(cue: boolean | string, nth?: number): void;
  destroy(): void;
}
export interface Figure {
  set(state: string, then?: string, ms?: number): void;
  destroy(): void;
}
interface DQAvatars {
  load(people: Record<string, unknown>, base: string): Promise<void>;
  has(name: string): boolean;
  arcade(host: HTMLElement, o: { base: string; now: () => number }): Arcade;
  figura(host: HTMLElement, o: { base: string; key: string }): Figure | null;
  cabina(host: HTMLElement, o: { base: string; now?: () => number }): Booth;
  cara(host: HTMLElement, o: { base: string; key: string; px: number }): boolean;
  apodo(name: string): string;
}
declare global {
  interface Window {
    DQAvatars?: DQAvatars;
  }
}

export const AVATARS_BASE = `${import.meta.env.BASE_URL}avatars/`;

let script: Promise<void> | null = null;
const loadScript = () =>
  (script ??= new Promise<void>((ok, fail) => {
    const s = document.createElement('script');
    s.src = `${AVATARS_BASE}render.js`;
    s.onload = () => ok();
    s.onerror = () => {
      script = null;
      fail(new Error('avatars'));
    };
    document.head.append(s);
  }));

const loaded = new Map<string, Promise<boolean>>();

/** Asks the server for this game's avatar pack once; true once it's drawn-ready (false: the game has none). */
export function useAvatars(pin: string | undefined): boolean {
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!pin) return;
    let alive = true;
    let p = loaded.get(pin);
    if (!p) {
      p = new Promise<boolean>((ok) => {
        socket.timeout(ACK_TIMEOUT_MS * 2).emit('game:avatars', (err, r) => {
          if (err || !r.ok || !r.pack) return ok(false);
          const people = r.pack.people;
          loadScript()
            .then(() => window.DQAvatars!.load(people, AVATARS_BASE))
            .then(() => ok(true), () => ok(false));
        });
      }).then((v) => {
        // Not there (yet): ask again next time.
        if (!v) loaded.delete(pin);
        return v;
      });
      loaded.set(pin, p);
    }
    let again = 0;
    void p.then((v) => {
      if (!alive) return;
      setReady(v);
      // A bad moment of the network: the faces (and the radio) can still come.
      if (!v && attempt < 20) again = window.setTimeout(() => setAttempt(attempt + 1), 4000);
    });
    return () => {
      alive = false;
      clearTimeout(again);
    };
  }, [pin, attempt]);
  return ready;
}
