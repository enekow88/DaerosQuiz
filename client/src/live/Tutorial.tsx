import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { DuelInfo, HostGameState, PlayerSelf, PublicGameState, QuestionResult, SurvivalInfo, WagerInfo } from '../../../shared/protocol';
import { toPublicQuestion, type Question } from '../../../shared/questionTypes';
import { FINAL_SHARES, LADDER_SHARES } from '../../../shared/scoring';
import { useT, type Translate } from '../i18n';
import { PlayerPhase } from '../pages/Play';
import { serverNow } from '../socket';
import { AvatarFigure } from './Avatar';

// The lunch game's rules on the big screen before the first question: one screen per chapter while Fabio and
// Luciana tell it (takes `tutorial.<n>`, played by the Booth, which says whose turn it is). Lines, phone and guests
// come in as they're mentioned. The phone shows the real phone screens (PlayerPhase) with a made-up game, so what
// people see is what they'll get. Who each chapter names comes with the takes, never from here.

export const TUTORIAL_CHAPTERS = 5;

/** A guest a chapter names, and in which turn of the talk. */
export interface TutorialCast {
  name: string;
  turn: number;
}

/** When something happens: this many seconds into a turn of the talk. */
type At = [turn: number, after: number];
type SceneId = 'lobby' | 'open' | 'answered' | 'wager' | 'bet' | 'final' | 'finalBet' | 'duel' | 'backed' | 'lives' | 'lost' | 'intro' | 'number' | 'right' | 'wrong' | 'champion' | 'deal1' | 'reset' | 'deal2' | 'back';
interface Chapter {
  phase?: 1 | 2 | 3;
  rows: [icon: string, at: At][];
  phone: [scene: SceneId, at: At][];
}
const CHAPTERS: Chapter[] = [
  { rows: [['📱', [2, 0]], ['🫵', [4, 0]], ['🤫', [4, 4]], ['😈', [4, 6.5]]], phone: [['lobby', [0, 0]], ['open', [4, 0]]] },
  {
    phase: 1,
    rows: [['✅', [0, 1.5]], ['🎲', [2, 0]], ['🔥', [3, 0]], ['⚔️', [4, 0]], ['❤️', [6, 1.5]]],
    phone: [['right', [0, 3.5]], ['wager', [2, 0]], ['bet', [3, 2]], ['duel', [4, 1]], ['backed', [5, 0.5]], ['deal1', [6, 1.5]]],
  },
  { phase: 2, rows: [['🏁', [0, 1.5]], ['🔄', [0, 5]], ['💰', [2, 0]], ['💛', [2, 5]], ['💪', [3, 0]]], phone: [['reset', [0, 5]], ['final', [2, 0]], ['finalBet', [2, 4.2]], ['deal2', [2, 6]], ['back', [3, 1.5]]] },
  { phase: 3, rows: [['❤️', [0, 5]], ['🌋', [1, 0]], ['👻', [1, 8.4]], ['🏆', [2, 0]]], phone: [['lives', [0, 5]], ['lost', [1, 0.5]], ['champion', [2, 0]]] },
  {
    rows: [['👀', [0, 4.2]], ['☝️', [1, 0]], ['⏱️', [2, 0]], ['🚦', [4, 0]]],
    phone: [['intro', [0, 1]], ['open', [0, 8.4]], ['answered', [1, 2]], ['number', [2, 1.5]], ['right', [4, 0]], ['wrong', [4, 3.2]]],
  },
];
/** What the finger taps in a scene just before the next one. */
const TAPS: Partial<Record<SceneId, string>> = {
  answered: '.tile',
  bet: '.wager-buttons button:last-child, .wager-screen button:last-of-type',
  finalBet: '.wager-buttons button:last-child, .wager-screen button:last-of-type',
  backed: 'button',
};
const TAP_LEAD = 0.9;

/** The quiz the recorded rules are about: a guest list and a last-one-standing round. */
export const tutorialFits = (g: HostGameState) => g.phase === 'lobby' && !!g.roster?.length && !!g.survivalLives?.length;

export function Tutorial({ n, turn, cast, g }: { n: number; turn: number; cast: TutorialCast[]; g: HostGameState }) {
  const t = useT();
  const c = CHAPTERS[n - 1];
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    setSecs(0);
    const t0 = Date.now();
    const id = window.setInterval(() => setSecs((Date.now() - t0) / 1000), 200);
    return () => clearInterval(id);
  }, [n, turn]);
  const due = ([k, s]: At) => turn > k || (turn === k && secs >= s);
  const at = c.phone.reduce((last, [, when], i) => (due(when) ? i : last), -1);
  const next = c.phone[at + 1];
  const tapping = !!next && !!TAPS[next[0]] && due([next[1][0], next[1][1] - TAP_LEAD]);
  const hero = cast[0]?.name ?? g.roster?.[0] ?? '';
  return (
    <div className={`tuto tuto-p${c.phase ?? 0}`} key={n}>
      <div className="tuto-bg" aria-hidden="true" />
      <div className="tuto-text">
        <ol className="tuto-map" aria-hidden="true">
          {([1, 2, 3] as const).map((p) => (
            <li key={p} className={c.phase === p ? 'now' : ''}>
              <b>{p}</b> {t(`tuto_map_${p}`)}
            </li>
          ))}
        </ol>
        <h2 className="tuto-title">{t(`tuto_${n}`)}</h2>
        <ul className="tuto-rows">
          {c.rows.map(([icon, when], k) => (
            <li key={k} className={due(when) ? 'in' : ''}>
              <span aria-hidden="true">{icon}</span> <span>{t(`tuto_${n}${'abcde'[k]}`)}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="tuto-phone-col">
        {at >= 0 && (
          <Phone tap={tapping ? TAPS[next[0]]! : null}>
            <Scene id={c.phone[at][0]} hero={hero} rivals={cast.slice(-2).map((p) => p.name)} g={g} />
          </Phone>
        )}
        {at >= 0 && <p className="tuto-example">{t('tuto_example')}</p>}
      </div>
      <div className={`tuto-figs n${cast.length}`}>
        {cast.map((p) => (
          <div key={p.name} className={`tuto-fig ${turn > p.turn ? 'in' : turn === p.turn ? 'in now' : ''}`}>
            <AvatarFigure who={p.name} state="espera" />
          </div>
        ))}
      </div>
      <p className="tuto-keys">
        {n} / {TUTORIAL_CHAPTERS} · {t(n === TUTORIAL_CHAPTERS ? 'tuto_keys_last' : 'tuto_keys')}
      </p>
    </div>
  );
}

const W = 360, H = 740; // a common phone, minus the browser's bars

/** A drawn phone around a document of its own (an iframe), so the phone screens get a phone's width and styles. */
function Phone({ tap, children }: { tap: string | null; children: ReactNode }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [body, setBody] = useState<HTMLElement | null>(null);
  const [scale, setScale] = useState(1);
  const [finger, setFinger] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const size = () => setScale((window.innerHeight * 0.74) / H);
    size();
    window.addEventListener('resize', size);
    return () => window.removeEventListener('resize', size);
  }, []);
  useEffect(() => {
    const doc = frame.current?.contentDocument;
    if (!doc) return;
    doc.documentElement.lang = document.documentElement.lang;
    for (const el of document.querySelectorAll<HTMLElement>('style, link[rel="stylesheet"]')) {
      const copy = doc.importNode(el, true);
      if (el instanceof HTMLLinkElement) (copy as HTMLLinkElement).href = el.href;
      doc.head.append(copy);
    }
    doc.body.className = 'tuto-screen';
    setBody(doc.body);
  }, []);
  useEffect(() => {
    const el = tap ? body?.querySelector(tap) : null;
    if (!el) return setFinger(null);
    const r = el.getBoundingClientRect();
    setFinger({ x: r.left + r.width / 2, y: Math.min(r.top + r.height / 2, H - 20) });
  }, [tap, body]);
  return (
    <div className="tuto-phone" style={{ width: W * scale, height: H * scale }}>
      <iframe ref={frame} title="" tabIndex={-1} width={W} height={H} style={{ transform: `scale(${scale})` }} />
      {finger && (
        <span className="tuto-finger" style={{ left: finger.x * scale, top: finger.y * scale }} aria-hidden="true">
          👆
        </span>
      )}
      {body && createPortal(children, body)}
    </div>
  );
}

function Scene({ id, hero, rivals, g }: { id: SceneId; hero: string; rivals: string[]; g: HostGameState }) {
  const t = useT();
  // Made once per scene: its countdowns run from here.
  const { game, me } = useMemo(() => sceneState(id, hero, rivals, g, t), [id, hero]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="play">
      <div className="play-bar">
        <b>{me.name}</b>
        <span className="play-score">{t('n_points', { n: me.score })}</span>
      </div>
      <PlayerPhase key={id} game={game} me={me} />
    </div>
  );
}

const ME = 'me';

/** The made-up game behind each phone screen. The question is invented: nothing any guest has answered. */
function sceneState(id: SceneId, hero: string, rivals: string[], g: HostGameState, t: Translate): { game: PublicGameState; me: PlayerSelf } {
  const now = serverNow();
  const roster = g.roster ?? [];
  const others = roster.filter((n) => n !== hero);
  const names = [others[0], hero, others[1], others[2]].filter(Boolean);
  const base = { id: 'demo', image: null, timeLimitSec: 20, points: 100, speedBonus: false, explanation: '' };
  const single = { ...base, type: 'single', prompt: t('tuto_demo_q'), options: names.map((text, i) => ({ id: `o${i}`, text, image: null, correct: i === 0 })) } as unknown as Question;
  const number = { ...base, type: 'number', prompt: t('tuto_demo_n'), timeLimitSec: 30, answer: 7, tolerance: 1, maxDistance: 3, decimals: 0, unit: '', slider: null, ranked: true } as unknown as Question;
  const game: PublicGameState = {
    pin: g.pin, title: g.title, language: g.language, phase: 'open', paused: false, pausedAt: null, restored: false, locked: false,
    playerCount: roster.length, answeredCount: 9, questionIndex: 6, questionCount: 45, question: toPublicQuestion(single), introEndsAt: null, readMs: 3000,
    openedAt: now, closesAt: now + 20_000, playSeed: null, buzz: null, reveal: null, leaderboard: null, reactions: false, wager: null, awards: null,
    awardIndex: 0, awardCount: 0, duel: null, survival: null, survivalLives: null, deal: null, rest: null, interrupted: false, film: false, reading: false, journey: null, lastStanding: false, serverNow: now,
  };
  const me: PlayerSelf = {
    playerId: ME, questionIndex: 6, name: hero, score: 1000, rank: 9, streak: 0, comeback: false, myAnswer: null, optionOrder: null, bet: null,
    wagerOffer: null, lastResult: null, ahead: null, card: null, duelBet: null,
  };
  const wager = (mode: WagerInfo['mode'], shares: readonly number[]): WagerInfo => ({ points: 100, mode, shares: [...shares], hint: t('tuto_demo_hint'), endsAt: now + 10_000, decided: 8, allIn: 2, won: null });
  const reveal = (fraction: 0 | 1, extra: Partial<QuestionResult> = {}) => {
    game.phase = 'reveal';
    game.closesAt = null;
    game.reveal = { solution: { kind: 'choice', correct: ['o0'] }, summary: { kind: 'choice', counts: { o0: 8, o1: 4, o2: 2, o3: 1 } }, answered: roster.length, explanation: '' } as PublicGameState['reveal'];
    me.myAnswer = fraction ? 'o0' : 'o2';
    me.score += fraction * 100;
    me.lastResult = { questionIndex: 6, answered: true, fraction, points: fraction * 100, streak: fraction, comebackBonus: 0, wager: null, ...extra };
  };
  const survival = (stage: SurvivalInfo['stage'], lives: number, lost = 0): SurvivalInfo => ({
    stage, number: stage === 'play' ? 1 : 0, sudden: false, suddenAfter: 10, suddenNext: false, reviveRun: 3, reviveUntil: 10, saved: false, immune: null, ghosts: [], winner: null,
    players: [{ playerId: ME, name: hero, person: hero, lives, start: 3, outAt: null, lost, run: null, back: false }],
  });
  const duel = (): DuelInfo => {
    const p = (k: number) => ({ playerId: `p${k}`, name: rivals[k] ?? '', person: rivals[k] ?? null, wins: 0, rank: k + 1, score: 1200 - k * 100 });
    return {
      number: 1, stage: 'vs', picker: null, eligible: [], fixed: null, a: p(0), b: p(1), endsAt: now + 12_000, played: 0, point: null, winner: null, steal: 0, stake: 300,
      bets: { a: 3, b: 2 }, backers: { a: [], b: [] }, betBonus: 100, watchBonus: 50,
    };
  };
  switch (id) {
    case 'lobby':
      game.phase = 'lobby';
      game.question = null;
      break;
    case 'intro':
      game.phase = 'intro';
      game.introEndsAt = now + 5500; // as long as they take to say it
      game.reading = true;
      game.readMs = 5500;
      game.closesAt = null;
      break;
    case 'answered':
      me.myAnswer = 'o0';
      break;
    case 'wager':
    case 'bet':
      game.phase = 'wager';
      game.wager = wager('ladder', LADDER_SHARES);
      me.wagerOffer = { zone: 'bottom', cap: 300 };
      if (id === 'bet') me.bet = { share: 100, amount: 300 };
      break;
    case 'final':
    case 'finalBet':
      game.phase = 'wager';
      game.questionIndex = me.questionIndex = 36;
      game.wager = wager('final', FINAL_SHARES);
      if (id === 'finalBet') me.bet = { share: 50, amount: 500 };
      break;
    case 'duel':
    case 'backed':
      game.phase = 'duel';
      game.question = null;
      game.duel = duel();
      if (id === 'backed') me.duelBet = 'a';
      break;
    case 'lives':
      game.phase = 'survival';
      game.question = null;
      game.survival = survival('intro', 3);
      break;
    case 'lost':
      game.survival = survival('play', 2, 1);
      reveal(0, { survival: { lives: 2, lost: 1, out: false, ghost: false, immune: false, saved: false } });
      break;
    case 'deal1':
    case 'reset':
    case 'deal2':
    case 'back': {
      const first = id === 'deal1' || id === 'reset';
      const back = id === 'back';
      game.phase = 'deal';
      game.question = null;
      game.deal = {
        number: first ? 1 : 2,
        rows: [{ playerId: ME, name: hero, person: hero, rank: first ? 1 : 4, score: 1000, had: first ? 0 : back ? 1 : 3, gained: first ? 3 : back ? 3 : 2, comeback: back }],
      };
      break;
    }
    case 'champion':
      game.phase = 'survival';
      game.question = null;
      me.rank = 1;
      game.survival = { ...survival('result', 1), winner: { playerId: ME, name: hero, person: hero } as SurvivalInfo['winner'] };
      break;
    case 'number':
      game.question = toPublicQuestion(number);
      game.closesAt = now + 30_000;
      break;
    case 'right':
      reveal(1);
      break;
    case 'wrong':
      reveal(0);
      break;
  }
  return { game, me };
}
