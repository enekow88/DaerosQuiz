import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { HostGameState } from '../../../shared/protocol';
import { detect, guestSlug, newMemory, nextChapter, type BroadcastMemory, type Moment } from './broadcast';
import { useT } from '../i18n';
import { setDuck } from './sound';
import { AVATARS_BASE, type Booth as BoothScene } from './useAvatars';

// The lunch game's radio broadcast on the big screen: Fabio and Luciana in their booth, voiced takes
// chosen by broadcast.ts. Full screen for the connection, a pause and the goodbye; a window in a corner
// otherwise. The takes come from the server only to whoever runs the game (they name the guests);
// a game without them shows nothing. A take is never cut by the game: the TV's own Next waits for it (`hold`),
// and if the game moves on anyway (a timer, another host screen) it is heard to the end. Under a question
// only the thread (`bg`: voices only, quieter, an ON AIR tag; a take that fits the time left). Only
// switching the radio (or the sound) off stops it.

type Turn = ['F' | 'L', number, number];
interface Take {
  file: string;
  slug: string | null;
  /** A story's chapter: told once played. */
  chapter?: [string, number];
}

const API = (pin: string, file: string) => `${import.meta.env.BASE_URL}api/broadcast/${encodeURIComponent(pin)}/${file}`;
const TAKE = /^([a-z_]+)\.\d+(?:@([a-z_]+))?\.mp3$/;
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

const QUEUE_MAX = 3;
const AMBIENCE = 0.22;
/** Talk underneath a question: their voices this loud (1 = reactions), the booth's sound lower too. */
const BG_VOICE = 0.8;
const BG_AMBIENCE = 0.12;

/** Set by the booth: `hold(go)` runs go once the take on the air ends and says true, or says false (nothing on the air). */
export type BoothHold = MutableRefObject<((go: () => void) => boolean) | null>;

export function Booth({ g, pin, on, hold }: { g: HostGameState; pin: string; on: boolean; hold?: BoothHold }) {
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
    after: null as (() => void) | null,
  });
  const ambience = useRef<HTMLAudioElement | null>(null);

  // The takes this game has (none: no broadcast).
  useEffect(() => {
    let live = true;
    fetch(API(pin, '_turnos.json'), { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((t: Record<string, Turn[]> | null) => {
        if (!live || !t) return;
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
      if (!s.playing) return false;
      s.queue = [];
      s.after = go;
      setHolding(true);
      return true;
    };
    return () => {
      hold.current = null;
    };
  }, [hold]);

  function release() {
    const s = st.current;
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
    scene.current?.habla(null);
    setDuck(false);
    clearTimeout(s.linger);
    clearTimeout(s.waiting);
    ambience.current?.pause();
    setShown('off');
    release(); // a Next that was waiting goes now
  }

  function pump() {
    const s = st.current;
    if (s.playing || s.after || !ready) return;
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
    if (!m || !take) return;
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
    // Under a question: voices only (the booth would cover it), the music not so far down.
    setShown(m.bg ? 'radio' : m.full ? 'full' : 'pip');
    setDuck(m.bg ? 'soft' : true);
    // The line opens: the booth's own sound underneath, and the radio's crackle the first time.
    if (!ambience.current) {
      ambience.current = new Audio(API(pin, 'son-cabina.mp3'));
      ambience.current.loop = true;
    }
    ambience.current.volume = m.bg ? BG_AMBIENCE : AMBIENCE;
    void ambience.current.play().catch(() => {});
    const start = () => {
      void audio.play().catch(() => done());
      const tick = () => {
        const t = audio.currentTime;
        const now = s.playing?.turns.find(([, a, z]) => t >= a && t < z);
        scene.current?.habla(now ? now[0] : null);
        s.raf = requestAnimationFrame(tick);
      };
      tick();
    };
    const done = () => {
      if (s.playing?.audio !== audio) return;
      cancelAnimationFrame(s.raf);
      s.playing = null;
      scene.current?.habla(null);
      setDuck(false);
      if (m!.ev === 'fin') void new Audio(API(pin, 'son-desconexion.mp3')).play().catch(() => {});
      if (s.after) {
        // The host pressed Next meanwhile: on with the game, off the air.
        s.linger = window.setTimeout(() => {
          if (st.current.playing) return;
          ambience.current?.pause();
          setShown('off');
        }, 600);
        release();
        return;
      }
      // Stay on a moment (the next one may follow at once), then go off the air.
      s.linger = window.setTimeout(() => {
        if (st.current.playing) return;
        ambience.current?.pause();
        setShown('off');
      }, 1500);
      window.setTimeout(pump, 350);
    };
    audio.addEventListener('ended', done);
    audio.addEventListener('error', done);
    if (!s.connected) {
      s.connected = true;
      const c = new Audio(API(pin, 'son-conexion.mp3'));
      c.volume = 0.8;
      void c.play().catch(() => {});
      window.setTimeout(start, 1600);
    } else start();
  }

  function offer(ms: Moment[]) {
    const s = st.current;
    if (!ms.length) return;
    s.queue = [...s.queue, ...ms].filter((m) => m.valid(s.g)).sort((a, b) => b.prio - a.prio).slice(0, QUEUE_MAX);
    pump();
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
  const alto = shown === 'pip' && ((!!g.survival && (g.phase === 'reveal' || g.phase === 'survival')) || g.phase === 'leaderboard');
  // On the podium: the free corner, top left (the other places are listed on the right).
  const izq = shown === 'pip' && g.phase === 'podium';
  return (
    <>
      <div className={`booth booth-${shown} ${alto ? 'booth-alto' : izq ? 'booth-izq' : ''}`} ref={host} aria-hidden="true" />
      {shown === 'radio' && <div className="booth-onair">{t('present_radio_onair')}</div>}
      {holding && <div className="booth-hold">{t('present_radio_wait')}</div>}
    </>
  );
}
