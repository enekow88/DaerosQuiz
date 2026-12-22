import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { HostGameState } from '../../../shared/protocol';
import { ENTRANCES, TAKE, detect, guestSlug, newMemory, nextChapter, type BroadcastMemory, type Moment } from './broadcast';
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
// Kept for the game's length in the TV's tab: a reload doesn't greet everyone again.
const KEY = (pin: string) => `daerosquiz.radio.${pin}`;
function loadMemory(pin: string): BroadcastMemory {
  try {
    const m = JSON.parse(sessionStorage.getItem(KEY(pin)) ?? 'null');
    if (m && Array.isArray(m.done))
      return { done: new Set(m.done), leader: m.leader ?? null, streaks: new Map(m.streaks ?? []), chapters: m.chapters ?? {}, talks: m.talks ?? 0 };
  } catch {
    /* a fresh one */
  }
  return newMemory();
}
function saveMemory(pin: string, m: BroadcastMemory): void {
  try {
    sessionStorage.setItem(KEY(pin), JSON.stringify({ done: [...m.done], leader: m.leader, streaks: [...m.streaks], chapters: m.chapters, talks: m.talks }));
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
/** Talk underneath a question: their voices this loud (1 = reactions), the booth's sound lower too. */
const BG_VOICE = 0.8;
const BG_AMBIENCE = 0.12;

/** Set by the booth: `hold(go)` runs go once the take on the air ends and says true, or says false (nothing on the air). */
export type BoothHold = MutableRefObject<((go: () => void) => boolean) | null>;

/** Set by the booth: say the tutorial's chapter n now, cutting whatever is on the air; `done` when it's been heard.
 *  `onTurn(i)` as each turn of the talk starts. Returns who the chapter names (null: it can't be said: no takes, or the radio is off). null = stop. */
export type BoothTell = MutableRefObject<((n: number | null, done?: () => void, onTurn?: (i: number) => void) => TutorialCast[] | null) | null>;

export function Booth({ g, pin, on, hold, tell }: { g: HostGameState; pin: string; on: boolean; hold?: BoothHold; tell?: BoothTell }) {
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
    playing: null as { m: Moment; audio: HTMLAudioElement; turns: Turn[] } | null,
    used: new Map<string, number>(),
    index: new Map<string, Take[]>(),
    linger: 0,
    raf: 0,
    connected: false,
    waiting: 0,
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
  const [noise, setNoise] = useState<false | 'in' | 'out'>(false);
  const cast = useRef<Record<string, TutorialCast[]>>({});
  const ambience = useRef<HTMLAudioElement | null>(null);

  // The takes this game has (none: no broadcast).
  useEffect(() => {
    let live = true;
    fetch(API(pin, '_turnos.json'), { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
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
        setTurns(t);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [pin]);

  const ready = on && !!turns && !!window.DQAvatars?.has('_fabio');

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
  const pending = () => st.current.queue.filter((m) => st.current.g.phase === 'rest' || isIntruder(m));
  /** Tell the server when the intruder is due, in, and gone: no screen can go on meanwhile. */
  function tellServer() {
    const s = st.current;
    const due = isIntruder(s.playing?.m) || s.queue.some(isIntruder);
    const state = due ? (s.inside ? 'on' : 'hold') : null;
    if (state === s.sent) return;
    s.sent = state;
    socket.emit('host:interrupt', { state });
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
    scene.current?.habla(null);
    setDuck(false);
    clearTimeout(s.linger);
    clearTimeout(s.waiting);
    ambience.current?.pause();
    setStadium(false);
    setShown('off');
    release(); // a Next that was waiting goes now
  }

  function pump() {
    const s = st.current;
    if (s.playing || (s.after && !pending().length) || !ready) return;
    let m: Moment | undefined;
    let take: Take | null = null;
    while ((m = s.queue.shift())) {
      if (!m.valid(s.g)) continue;
      // Its moment hasn't come yet (the lava's drum roll): back in line, and look again then.
      const wait = (m.at ?? 0) - (Date.now() + s.skew);
      if (wait > 0) {
        s.queue.unshift(m);
        clearTimeout(s.waiting);
        s.waiting = window.setTimeout(pump, wait + 20);
        return;
      }
      take = chooseTake(m);
      if (take) break;
    }
    if (!m || !take) {
      if (s.after) release();
      else tellServer();
      return;
    }
    clearTimeout(s.linger);
    const audio = new Audio(API(pin, take.file));
    const tt = turns?.[take.file] ?? [];
    s.used.set(take.file, Date.now());
    if (take.chapter) {
      s.mem.chapters[take.chapter[0]] = take.chapter[1];
      saveMemory(pin, s.mem);
    }
    audio.volume = m.bg ? BG_VOICE : 1;
    s.playing = { m, audio, turns: tt };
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
      void audio.play().catch(() => done());
      let turn = -1;
      // The intruder is in from his first word to his last.
      const his = tt.filter(([who]) => who === 'I');
      let inside = false;
      const tick = () => {
        const t = audio.currentTime;
        const now = s.playing?.turns.find(([, a, z]) => t >= a && t < z);
        const i = now ? tt.indexOf(now) : -1;
        if (i > turn) {
          turn = i;
          if (s.telling && m!.take) s.onTurn?.(i);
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
        scene.current?.habla(now ? now[0] : null);
        s.raf = requestAnimationFrame(tick);
      };
      tick();
    };
    const done = () => {
      if (s.playing?.audio !== audio) return;
      cancelAnimationFrame(s.raf);
      s.playing = null;
      s.inside = false;
      scene.current?.intruso?.(false);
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
    audio.addEventListener('ended', done);
    audio.addEventListener('error', done);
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
    s.queue = [...s.queue, ...ms].filter((m) => m.valid(s.g)).sort((a, b) => b.prio - a.prio).slice(0, QUEUE_MAX);
    pump();
    tellServer();
  }

  // Every new state: what it brings; a question being read cuts the broadcast.
  useEffect(() => {
    const s = st.current;
    s.g = g;
    s.skew = g.serverNow - Date.now();
    if (!ready) {
      s.prev = g;
      return;
    }
    // A question comes up: what's waiting is stale (what's playing is heard to the end); its own word comes next.
    if (g.phase === 'intro' && s.prev?.phase !== 'intro') s.queue = [];
    offer(detect(s.prev, g, s.mem, Date.now() + s.skew));
    saveMemory(pin, s.mem);
    s.prev = g;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g, ready]);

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
  const alto = shown === 'pip' && ((!!g.survival && (g.phase === 'reveal' || g.phase === 'survival')) || g.phase === 'leaderboard' || st.current.telling);
  // On the podium: the free corner, top left (the other places are listed on the right).
  const izq = shown === 'pip' && g.phase === 'podium';
  return (
    <>
      <div className={`booth booth-${shown} ${g.phase === 'rest' ? 'booth-rest' : ''} ${alto ? 'booth-alto' : izq ? 'booth-izq' : ''}`} ref={host} aria-hidden="true" />
      {noise && <Static text={noise === 'in'} />}
      {shown === 'radio' && <div className="booth-onair">{t('present_radio_onair')}</div>}
      {holding && <div className="booth-hold">{t(g.phase === 'rest' ? 'present_radio_rest' : 'present_radio_wait')}</div>}
    </>
  );
}
