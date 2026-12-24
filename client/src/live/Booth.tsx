import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { HostGameState } from '../../../shared/protocol';
import { SUDDEN, TIE_JAB, ENTRANCES, READING, TAKE, detect, guestSlug, newMemory, nextChapter, nextUp, type BroadcastMemory, type Moment } from './broadcast';
import { useT } from '../i18n';
import { socket } from '../socket';
import { Static } from './Static';
import { setDuck, sfx } from './sound';
import { setStadium } from './soundtrack';
import type { TutorialCast } from './Tutorial';
import { AVATARS_BASE, type Booth as BoothScene } from './useAvatars';

// The lunch game's radio broadcast on the big screen: Fabio and Luciana in their booth, voiced takes
// chosen by broadcast.ts. Full screen for the connection, a pause and the goodbye; a window in a corner
// otherwise. The takes come from the server only to whoever runs the game (they name the guests);
// a game without them shows nothing. A take is never cut by the game: the TV's own Next waits for it (`hold`),
// and if the game moves on anyway (a timer, another host screen) it is heard to the end. Under a question
// only the thread (`bg`: voices only, quieter, an ON AIR tag; a take that fits the time left). Only
// switching the radio (or the sound) off stops it.

type Turn = ['F' | 'L' | 'I', number, number];
interface Take {
  file: string;
  slug: string | null;
  /** A story's chapter: told once played. */
  chapter?: [string, number];
}

const API = (pin: string, file: string) => `${import.meta.env.BASE_URL}api/broadcast/${encodeURIComponent(pin)}/${file}`;
// Kept in the TV's browser: a reload (or the browser closing) doesn't greet everyone again.
const KEY = (pin: string) => `daerosquiz.radio.${pin}`;
function loadMemory(pin: string): BroadcastMemory {
  try {
    const m = JSON.parse(localStorage.getItem(KEY(pin)) ?? 'null');
    if (m && Array.isArray(m.done))
      return { done: new Set(m.done), leader: m.leader ?? null, streaks: new Map(m.streaks ?? []), chapters: m.chapters ?? {}, talks: m.talks ?? 0, named: m.named ?? {}, last: m.last ?? '', read: m.read ?? undefined };
  } catch {
    /* a fresh one */
  }
  return newMemory();
}
function saveMemory(pin: string, m: BroadcastMemory): void {
  try {
    localStorage.setItem(KEY(pin), JSON.stringify({ done: [...m.done], leader: m.leader, streaks: [...m.streaks], chapters: m.chapters, talks: m.talks, named: m.named, last: m.last, read: m.read }));
  } catch {
    /* not kept */
  }
}

/** Snow on the screen before the intruder's first word. */
const STATIC_MS = 2000;
const QUEUE_MAX = 4; // the goodbye comes in four
const AMBIENCE = 0.22;
/** The station's ident, until the greeting starts. */
const IDENT_MS = 6000;
/** A take whose sound doesn't come or stops moving for this long is given up: nothing waits for a dead file. */
const STALL_MS = 5000;
/** Next waits this long at most for the radio to be there, on a page just loaded. */
const LOADING_MS = 8000;
/** What a spoken word before the question may take, when it's still to be chosen. */
const WORD_MS = 9000;
/** Every take is fetched ahead and kept: no word depends on the network at that moment. First, what the game waits for. */
const AHEAD = ['pregunta', 'intruso_', 'descanso_', 'gracias', 'reparto_', 'tutorial', 'sig', 'tip_', 'lava_'];
const kept = new Map<string, string>();
async function fetchAhead(pin: string, files: string[], live: () => boolean) {
  const takes = files.filter((f) => TAKE.test(f));
  const first = AHEAD.flatMap((p) => takes.filter((f) => f.startsWith(p)));
  const todo = [...new Set([...first, ...takes])];
  const one = async () => {
    for (let f = todo.shift(); f && live(); f = todo.shift()) {
      for (let k = 0; k < 5 && live() && !kept.has(f); k++) {
        try {
          const r = await fetch(API(pin, f), { credentials: 'same-origin', signal: AbortSignal.timeout(20_000) });
          if (!r.ok && r.status < 500) break;
          if (!r.ok) throw new Error(String(r.status));
          kept.set(f, URL.createObjectURL(await r.blob()));
        } catch {
          await new Promise((ok) => setTimeout(ok, 1500 * (k + 1)));
        }
      }
    }
  };
  await Promise.all([one(), one(), one()]);
}
/** Talk underneath a question: their voices this loud (1 = reactions), the booth's sound lower too. */
const BG_VOICE = 0.8;
const BG_AMBIENCE = 0.12;

/** Set by the booth: `hold(go)` runs go once the take on the air ends and says true, or says false (nothing on the air). */
export type BoothHold = MutableRefObject<((go: () => void) => boolean) | null>;

/** Set by the booth: say the tutorial's chapter n now, cutting whatever is on the air; `done` when it's been heard.
 *  `onTurn(i)` as each turn of the talk starts. Returns who the chapter names (null: it can't be said: no takes, or the radio is off). null = stop. */
export type BoothTell = MutableRefObject<((n: number | null, done?: () => void, onTurn?: (i: number) => void) => TutorialCast[] | null) | null>;

/** The podium's steps, risen as they're told: 0 = about to tell them, 1 the third … 3 everyone (told, or it won't be). */
const PODIUM_STEP: Record<string, number> = { podio_tercero: 1, podio_segundo: 2, campeon: 3 };

export function Booth({ g, pin, on, hold, tell, onPodium, opening }: { g: HostGameState; pin: string; on: boolean; hold?: BoothHold; tell?: BoothTell; onPodium?: (step: number) => void; opening?: 'quiet' | 'opened' }) {
  const t = useT();
  const [holding, setHolding] = useState(false);
  const [turns, setTurns] = useState<Record<string, Turn[]> | null>(null);
  const [shown, setShown] = useState<'off' | 'pip' | 'full' | 'radio'>('off');
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<BoothScene | null>(null);
  // What was already said in this tab (read once: a reload doesn't greet everyone again).
  const [mem0] = useState(() => loadMemory(pin));
  const st = useRef({
    mem: mem0,
    prev: null as HostGameState | null,
    g,
    skew: 0,
    queue: [] as Moment[],
    playing: null as { m: Moment; audio: HTMLAudioElement; turns: Turn[]; file: string; end: (ok: boolean) => void; /** When its sound last moved, and where it was. */ moved: number; at: number } | null,
    used: new Map<string, number>(),
    index: new Map<string, Take[]>(),
    linger: 0,
    raf: 0,
    connected: false,
    waiting: 0,
    /** Who came in with nobody saying so (they were talking): told together. */
    arrivals: 0,
    /** The tutorial is on: nothing else is said. */
    telling: false,
    told: null as (() => void) | null,
    onTurn: null as ((i: number) => void) | null,
    ident: null as HTMLAudioElement | null,
    after: null as (() => void) | null,
    /** What the server knows about an interruption. */
    sent: null as 'hold' | 'on' | null,
    /** The intruder is (getting) in. */
    inside: false,
    noise: 0,
  });
  // The opening film (Opening.tsx): nothing is said before it; when it's over they greet everyone.
  st.current.mem.quiet = opening === 'quiet';
  st.current.mem.opened = opening === 'opened';
  const [noise, setNoise] = useState<false | 'in' | 'out'>(false);
  const cast = useRef<Record<string, TutorialCast[]>>({});
  const ambience = useRef<HTMLAudioElement | null>(null);

  // The takes this game has (none: no broadcast).
  useEffect(() => {
    let live = true;
    const load = () =>
      fetch(API(pin, '_turnos.json'), { credentials: 'same-origin', signal: AbortSignal.timeout(15_000) })
        .then((r) => {
          if (r.status >= 500) throw new Error(String(r.status));
          if (!r.ok) arriving.current = false; // 404: this game has no broadcast
          return r.ok ? r.json() : null;
        })
        .then((t: Record<string, Turn[]> | null) => {
          if (!live || !t) return;
          cast.current = (t as unknown as { _salen?: Record<string, TutorialCast[]> })._salen ?? {};
          const index = new Map<string, Take[]>();
          for (const file of Object.keys(t)) {
            const m = TAKE.exec(file);
            if (!m) continue;
            index.set(m[1], [...(index.get(m[1]) ?? []), { file, slug: m[2] ?? null }]);
          }
          st.current.index = index;
          st.current.mem.jabs = new Set([...index].flatMap(([ev, ts]) => (ev.startsWith('zasca_') || ev === TIE_JAB ? ts.map((x) => (x.slug ? `${ev}@${x.slug}` : ev)) : [])));
          setTurns(t);
          void fetchAhead(pin, Object.keys(t), () => live);
        })
        // The network, not the game: the radio comes when it does.
        .catch(() => live && window.setTimeout(() => live && void load(), 3000));
    void load();
    return () => {
      live = false;
    };
  }, [pin]);

  const ready = on && !!turns && !!window.DQAvatars?.has('_fabio');
  const born = useRef(Date.now());
  /** Whether the radio is still being fetched. */
  const arriving = useRef(true);
  arriving.current = arriving.current && on && !ready;

  // The booth's drawing, once.
  useEffect(() => {
    if (!ready || !host.current || !window.DQAvatars) return;
    scene.current = window.DQAvatars.cabina(host.current, { base: AVATARS_BASE, now: () => Date.now() + st.current.skew });
    return () => {
      scene.current?.destroy();
      scene.current = null;
    };
  }, [ready]);

  // Everything stops when the broadcast is switched off (or sound is).
  useEffect(() => {
    if (ready) return;
    stop(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  useEffect(
    () => () => {
      st.current.after = null; // leaving the page: no Next on the way out
      stop(0);
    },
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );

  /** A take's length (s): its last turn's end and the breath after it. */
  const lengthOf = (file: string) => {
    const t = turns?.[file];
    return (t?.length ? t[t.length - 1][2] : 0) + 0.35;
  };

  function chooseTake(m: Moment): Take | null {
    const s = st.current;
    if (m.take) return turns?.[m.take] ? { file: m.take, slug: null } : null;
    // Only what is over in time (talk under a question ends before its last seconds).
    const fits = (file: string) => !m.fitBy || Date.now() + s.skew + lengthOf(file) * 1000 <= m.fitBy;
    for (const ev of [m.ev, ...(m.alt ?? [])]) {
      if (ev === 'hilo') {
        const c = nextChapter(s.mem, (story, n) => !!turns?.[`${story}.${n}.mp3`]);
        const file = c && `${c[0]}.${c[1]}.mp3`;
        if (c && file && fits(file)) return { file, slug: null, chapter: c };
        continue;
      }
      // The moment's own takes are about its guest; the fallbacks are about nobody.
      const slug = ev === m.ev && m.who ? guestSlug(m.who) : null;
      const all = (s.index.get(ev) ?? []).filter((t) => t.slug === slug && fits(t.file));
      if (all.length) return [...all].sort((a, b) => (s.used.get(a.file) ?? 0) - (s.used.get(b.file) ?? 0) || Math.random() - 0.5)[0];
    }
    return null;
  }

  // The TV's Next while they talk: it goes once they're done (and nothing new starts meanwhile).
  useEffect(() => {
    if (!hold) return;
    hold.current = (go) => {
      const s = st.current;
      // Just loaded, and the radio still on its way: what it has to say here would be lost. (The key isn't kept.)
      if (arriving.current && Date.now() - born.current < LOADING_MS) return true;
      // A break's talk may come in several pieces: all of them are heard.
      const more = pending();
      if (!s.playing && !more.length) return false;
      s.queue = more;
      s.after = go;
      setHolding(!!s.playing); // still to come: not a word, it's a surprise
      return true;
    };
    return () => {
      hold.current = null;
    };
  }, [hold]);

  useEffect(() => {
    if (!tell) return;
    tell.current = (n, done, onTurn) => {
      const s = st.current;
      const file = `tutorial.${n}.mp3`;
      if (n !== null && (!ready || !turns?.[file])) return null;
      cancelAnimationFrame(s.raf);
      s.playing?.audio.pause();
      s.ident?.pause();
      s.playing = null;
      s.after = null;
      setHolding(false);
      s.telling = n !== null;
      s.told = done ?? null;
      s.onTurn = onTurn ?? null;
      s.queue = [];
      if (n === null) {
        stop(0);
        return [];
      }
      s.queue = [{ ev: 'tutorial', take: file, prio: 10, valid: (x) => x.phase === 'lobby' }];
      pump();
      return cast.current[file] ?? [];
    };
    return () => {
      tell.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tell, ready, turns]);

  const isIntruder = (m?: Moment) => !!m?.ev.startsWith('intruso');
  /** Talk still to come that the game waits for: a break's pieces, or the intruder. */
  /** What's still falling (or climbing out) over the lava: the TV's Next waits to see it, and to hear it. */
  const falling = (m: Moment) => m.at !== undefined && !m.bg && !!st.current.g.survival && st.current.g.phase === 'reveal';
  const pending = () => st.current.queue.filter((m) => falling(m) || st.current.g.phase === 'rest' || m.ev in PODIUM_STEP || isIntruder(m) || m.ev === READING || m.ev === SUDDEN);
  /** Tell the server when the intruder is due, in, and gone: no screen can go on meanwhile. */
  function tellServer() {
    const s = st.current;
    const due = isIntruder(s.playing?.m) || s.queue.some(isIntruder);
    const state = due ? (s.inside ? 'on' : 'hold') : null;
    if (state === s.sent) return;
    s.sent = state;
    socket.emit('host:interrupt', { state });
  }
  /** Tell the server how much longer the question's reading needs, with what's said before it: its clock waits. */
  function tellReading(left?: number) {
    const s = st.current;
    const v = s.g.voice;
    if (s.g.phase !== 'intro' || !v || !turns?.[v.take]) return;
    if (left === undefined) {
      const p = s.playing;
      const on = p?.m.ev === READING;
      if (!on && !s.queue.some((m) => m.ev === READING)) return;
      // (Its start may be set after the new question's bumper.)
      const due = s.queue.find((m) => m.ev === READING)?.at;
      const wait = on || due === undefined ? 0 : Math.max(0, due - (Date.now() + s.skew));
      left = (p ? Math.max(0, lengthOf(p.file) - p.audio.currentTime) * 1000 + 700 : 0) + (on ? 0 : s.queue.filter((m) => m.ev !== READING && m.valid(s.g)).length * WORD_MS + lengthOf(v.take) * 1000 + 2500) + wait;
    }
    socket.emit('host:reading', { questionIndex: s.g.questionIndex, leftMs: Math.round(left) });
  }
  function snow(kind: 'in' | 'out', ms: number) {
    const s = st.current;
    clearTimeout(s.noise);
    setNoise(kind);
    if (kind === 'in') sfx.staticNoise();
    s.noise = window.setTimeout(() => setNoise(false), ms);
  }

  function release() {
    const s = st.current;
    tellServer(); // before going on: it's over
    const go = s.after;
    s.after = null;
    setHolding(false);
    go?.();
  }

  /** fade: ms (0 = at once). */
  function stop(fade: number) {
    const s = st.current;
    cancelAnimationFrame(s.raf);
    const p = s.playing;
    s.playing = null;
    s.queue = [];
    s.inside = false;
    clearTimeout(s.noise);
    setNoise(false);
    s.ident?.pause();
    if (p) {
      if (fade) {
        const a = p.audio;
        const t0 = performance.now();
        const v0 = a.volume;
        const step = () => {
          const k = v0 * (1 - (performance.now() - t0) / fade);
          a.volume = Math.max(0, k);
          if (k > 0) requestAnimationFrame(step);
          else a.pause();
        };
        step();
      } else p.audio.pause();
    }
    scene.current?.intruso?.(false);
    scene.current?.descanso?.(false);
      scene.current?.boca?.(null);
    scene.current?.habla(null);
    setDuck(false);
    clearTimeout(s.linger);
    clearTimeout(s.waiting);
    ambience.current?.pause();
    setStadium(false);
    setShown('off');
    if (s.g.phase === 'podium') onPodium?.(3);
    release(); // a Next that was waiting goes now
  }

  function pump() {
    const s = st.current;
    if (s.playing || (s.after && !pending().length) || !ready) return;
    let m: Moment | null = null;
    let take: Take | null = null;
    while (!take) {
      const next = nextUp(s.queue, s.g, Date.now() + s.skew);
      s.arrivals += next.gone.filter((x) => x.ev === 'llega').length;
      m = next.m;
      if (!m) {
        s.queue = [];
        break;
      }
      // Its moment hasn't come yet (the lava's drum roll): look again then.
      if (next.wait > 0) {
        s.queue = [m, ...next.rest];
        clearTimeout(s.waiting);
        s.waiting = window.setTimeout(pump, next.wait + 20);
        return;
      }
      s.queue = next.rest;
      take = chooseTake(m);
    }
    // Several came in while they were talking: one word for all of them.
    if (!take && s.g.phase === 'lobby' && s.arrivals > 1) {
      const all: Moment = { ev: 'llegan', prio: 3, valid: (x) => x.phase === 'lobby' };
      take = chooseTake(all);
      if (take) m = all;
    }
    if (m && take && (m.ev === 'llegan' || m.ev === 'todos_listos' || m.ev === 'saludo')) s.arrivals = 0;
    // The podium: told to its end, or it can't be.
    if (!take && s.g.phase === 'podium') onPodium?.(3);
    if (!m || !take) {
      if (s.after) release();
      else tellServer();
      return;
    }
    clearTimeout(s.linger);
    const audio = new Audio(kept.get(take.file) ?? API(pin, take.file));
    const tt = turns?.[take.file] ?? [];
    s.used.set(take.file, Date.now());
    if (take.chapter) {
      s.mem.chapters[take.chapter[0]] = take.chapter[1];
      saveMemory(pin, s.mem);
    }
    audio.volume = m.bg ? BG_VOICE : 1;
    s.playing = { m, audio, turns: tt, file: take.file, end: (ok) => done(ok), moved: Date.now(), at: 0 };
    tellReading();
    if (m.ev === READING) audio.addEventListener('playing', () => tellReading());
    // He opens the take: the signal goes first, then it's him.
    const hijack = isIntruder(m) && tt[0]?.[0] === 'I';
    if (hijack) {
      s.inside = true;
      snow('in', STATIC_MS);
    }
    tellServer();
    // Under a question: voices only (the booth would cover it), the music not so far down.
    setShown(m.bg ? 'radio' : m.full ? 'full' : s.g.phase === 'deal' || s.g.phase === 'map' ? 'radio' : 'pip');
    setDuck(m.bg ? 'soft' : true);
    // The line opens: the booth's own sound underneath, and the radio's crackle the first time.
    if (!ambience.current) {
      ambience.current = new Audio(API(pin, 'son-cabina.mp3'));
      ambience.current.loop = true;
    }
    ambience.current.volume = m.bg ? BG_AMBIENCE : AMBIENCE;
    void ambience.current.play().catch(() => {});
    // And the ground behind them: the crowd sings when it matters.
    setStadium(m.bg ? 'soft' : true, !!s.g.survival || ['duel', 'podium', 'awards'].includes(s.g.phase));
    let started = false;
    const start = () => {
      // Once, and not if the radio was switched off while tuning in.
      if (started || s.playing?.audio !== audio) return;
      started = true;
      if (m!.ev in PODIUM_STEP) onPodium?.(PODIUM_STEP[m!.ev]);
      void audio.play().catch(() => done(false));
      let turn = -1;
      // The intruder is in from his first word to his last.
      const his = tt.filter(([who]) => who === 'I');
      let inside = false;
      // A break: they smoke and drink, sure that nobody hears them, until they find out. What they do and when comes
      // with the takes (`_escenas` in their list of turns); without it, they find out at the last words.
      const nth = Number(/^descanso_(\d)/.exec(m!.ev)?.[1] ?? 0);
      const cues = nth && tt.length ? ((turns as unknown as { _escenas?: Record<string, [string, number][]> })?._escenas?.[take.file] ?? [['pillados', tt[tt.length - 1][1]] as [string, number]]) : [];
      let cue = 0;
      // How open the mouth is, a digit every 50 ms, for the takes that come with it.
      const mouth = (turns as unknown as { _voz?: Record<string, string> })?._voz?.[take.file];
      if (nth) scene.current?.descanso?.(true, nth);
      const tick = () => {
        const t = audio.currentTime;
        const now = s.playing?.turns.find(([, a, z]) => t >= a && t < z);
        const i = now ? tt.indexOf(now) : -1;
        if (i > turn) {
          turn = i;
          if (s.telling && m!.take) s.onTurn?.(i);
        }
        for (; cue < cues.length && t >= cues[cue][1]; cue++) {
          scene.current?.descanso?.(cues[cue][0]);
          if (cues[cue][0] === 'pillados') sfx.slam();
        }
        const isIn = his.length > 0 && t >= his[0][1] && t < his[his.length - 1][2];
        if (isIn !== inside) {
          inside = isIn;
          s.inside = isIn;
          scene.current?.intruso?.(isIn, ENTRANCES[m!.ev]);
          sfx.slam();
          if (!isIn) snow('out', 500);
          else if (!hijack) snow('in', 1000);
          tellServer();
        }
        scene.current?.boca?.(mouth ? Number(mouth[Math.floor(t * 20)] ?? 0) / 9 : null);
        scene.current?.habla(now ? now[0] : null);
        s.raf = requestAnimationFrame(tick);
      };
      tick();
    };
    // ok: heard to its end (not a file that didn't come, or that got stuck).
    const done = (ok: boolean) => {
      if (s.playing?.audio !== audio) return;
      audio.pause();
      // Read: it opens. Not heard: time to read it, and then it opens.
      if (m!.ev === READING) tellReading(ok ? 250 : lengthOf(take!.file) * 1000);
      cancelAnimationFrame(s.raf);
      s.playing = null;
      s.inside = false;
      scene.current?.intruso?.(false);
      scene.current?.descanso?.(false);
    scene.current?.boca?.(null);
      scene.current?.habla(null);
      setDuck(false);
      if (s.telling) {
        const told = s.told;
        s.told = null;
        told?.();
        if (s.playing) return; // straight on to the next chapter
      }
      if (m!.ev === 'fin' || m!.ev === 'intruso_3') void new Audio(API(pin, 'son-desconexion.mp3')).play().catch(() => {});
      if (s.after && !pending().length) {
        // The host pressed Next meanwhile: on with the game, off the air.
        s.linger = window.setTimeout(() => {
          if (st.current.playing) return;
          ambience.current?.pause();
          setStadium(false);
          setShown('off');
        }, 600);
        release();
        return;
      }
      tellServer();
      // Stay on a moment (the next one may follow at once), then go off the air.
      s.linger = window.setTimeout(() => {
        if (st.current.playing) return;
        ambience.current?.pause();
        setStadium(false);
        setShown('off');
      }, 1500);
      window.setTimeout(pump, 350);
    };
    audio.addEventListener('ended', () => done(true));
    audio.addEventListener('error', () => done(false));
    if (!s.connected) {
      s.connected = true;
      // Tuning in and the station's ident before the greeting; a plain crackle anywhere else (a reload mid-game).
      const crackle = () => {
        const c = new Audio(API(pin, 'son-conexion.mp3'));
        c.volume = 0.8;
        void c.play().catch(() => {});
        window.setTimeout(start, 1600);
      };
      if (m.full && s.g.phase === 'lobby') {
        const c = new Audio(API(pin, 'son-sintonia.mp3'));
        s.ident = c;
        c.volume = 0.8;
        c.addEventListener('playing', () => window.setTimeout(start, IDENT_MS), { once: true });
        void c.play().catch(crackle); // not there
      } else crackle();
    } else if (hijack) window.setTimeout(start, STATIC_MS);
    else start();
  }

  function offer(ms: Moment[]) {
    const s = st.current;
    if (s.telling && s.g.phase !== 'lobby') s.telling = false;
    if (!ms.length || s.telling) return;
    if (ms.some((m) => m.ev in PODIUM_STEP)) onPodium?.(0);
    const all = [...s.queue, ...ms].filter((m) => m.valid(s.g)).sort((a, b) => b.prio - a.prio);
    s.arrivals += all.slice(QUEUE_MAX).filter((m) => m.ev === 'llega').length;
    s.queue = all.slice(0, QUEUE_MAX);
    pump();
    tellServer();
    tellReading();
  }

  // Every new state: what it brings; a question being read cuts the broadcast.
  useEffect(() => {
    const s = st.current;
    s.g = g;
    s.skew = g.serverNow - Date.now();
    if (!ready) {
      // Switched off: what goes by isn't told later. Still on its way after a page load: this screen is still to be told.
      if (!arriving.current) s.prev = g;
      return;
    }
    // Paused halfway through reading a question: it's read again when they come back.
    if (g.paused && s.playing?.m.ev === READING) s.playing.end(false);
    // A question comes up: what's waiting is stale (what's playing is heard to the end); its own word comes next.
    if (g.phase === 'intro' && s.prev?.phase !== 'intro') s.queue = [];
    offer(detect(s.prev, g, s.mem, Date.now() + s.skew));
    saveMemory(pin, s.mem);
    // Loaded while paused: the screen is told when the game carries on.
    if (s.prev || !g.paused) s.prev = g;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g, ready]);

  // The film is over: on the air.
  useEffect(() => {
    if (!ready || opening !== 'opened') return;
    const s = st.current;
    offer(detect(s.g, s.g, s.mem, Date.now() + s.skew));
    saveMemory(pin, s.mem);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opening, ready]);

  // Nothing waits for a sound that doesn't come: a take that isn't moving is over.
  useEffect(() => {
    if (!ready) return;
    const id = window.setInterval(() => {
      const p = st.current.playing;
      if (!p) return;
      if (p.audio.currentTime !== p.at) {
        p.at = p.audio.currentTime;
        p.moved = Date.now();
      } else if (Date.now() - p.moved > STALL_MS + (p.at ? 0 : p.m.full ? IDENT_MS + 3000 : 0)) p.end(false);
    }, 500);
    // Back after losing the server: it has forgotten what's on the air here.
    const back = () => {
      st.current.sent = null;
      tellServer();
      tellReading();
    };
    // The page goes (a reload) while the intruder (or sudden death's announcement) is on, or about to be: again when it's back.
    const gone = () => {
      const s = st.current;
      const him = [s.playing?.m, ...s.queue].find((m) => m && (isIntruder(m) || m.ev === SUDDEN) && m.key);
      if (him) {
        s.mem.done.delete(him.key!);
        saveMemory(pin, s.mem);
      }
    };
    window.addEventListener('pagehide', gone);
    socket.on('connect', back);
    return () => {
      window.removeEventListener('pagehide', gone);
      clearInterval(id);
      socket.off('connect', back);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  // The clock runs between states (the last seconds of a question).
  useEffect(() => {
    if (!ready) return;
    const id = window.setInterval(() => {
      const s = st.current;
      if (s.g.phase === 'open') {
        offer(detect(s.g, s.g, s.mem, Date.now() + s.skew));
        saveMemory(pin, s.mem);
      }
    }, 500);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  if (!ready) return null;
  // Over the lava pit the corner window goes up top, small: the pillars run along the bottom.
  // On the standings too: next to the list (which leaves it room), never over the scores.
  const alto = shown === 'pip' && ((!!g.survival && (g.phase === 'reveal' || g.phase === 'survival')) || g.phase === 'leaderboard' || (g.phase === 'duel' && g.duel?.stage === 'pick') || st.current.telling);
  // On the podium: the free corner, top left (the other places are listed on the right).
  const izq = shown === 'pip' && g.phase === 'podium';
  // The fighters face to face: under the VS, between them (their names are in the corners, the bets along the bottom).
  const vs = shown === 'pip' && g.phase === 'duel' && g.duel?.stage === 'vs';
  return (
    <>
      <div className={`booth booth-${shown} ${g.phase === 'rest' ? 'booth-rest' : ''} ${alto ? 'booth-alto' : izq ? 'booth-izq' : vs ? 'booth-vs' : ''}`} ref={host} aria-hidden="true" />
      {noise && <Static text={noise === 'in'} />}
      {shown === 'radio' && <div className="booth-onair">{t('present_radio_onair')}</div>}
      {holding && <div className="booth-hold">{t(g.phase === 'rest' ? 'present_radio_rest' : 'present_radio_wait')}</div>}
    </>
  );
}
