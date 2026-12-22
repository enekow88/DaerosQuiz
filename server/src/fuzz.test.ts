// The whole lunch game, played badly: phones that drop, leave, come late and send rubbish, a host who
// pauses, presses Next at any moment or restarts the server. Whatever happens nothing throws, a restart
// loses nothing, and the game always gets to its end.  FUZZ=2000 npx tsx --test src/fuzz.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HostGameState } from '../../shared/protocol';
import type { Question } from '../../shared/questionTypes';
import { quizDocSchema } from '../../shared/schemas/quiz';
import { DEFAULT_SETTINGS } from '../../shared/schemas/quiz';
import { detect, newMemory } from '../../client/src/live/broadcast';
import { fromSnapshot, toSnapshot } from './live/checkpoint';
import { endPhase, betDuel, createGame, join, leaveGame, next, onDeadline, pickDuel, rankings, removePlayer, restoreAfterRestart, setConnected, setInterrupt, setPaused, setReading, start, submitAnswer, submitBet, type LiveGame } from './live/engine';
import { hostView, publicView, selfView } from './live/views';

const NAMES = Array.from({ length: 15 }, (_, i) => `Guest ${String.fromCharCode(65 + i)}`);
const GAMES = Number(process.env.FUZZ) || 25;
const FIRST = Number(process.env.FUZZ_FROM) || 1;

function quiz(r: () => number): Question[] {
  let n = 0;
  const q = (extra: object = {}): Question => {
    const k = r();
    const base = { id: `q${n++}`, prompt: `Q${n}`, image: null, timeLimitSec: 20, voice: r() < 0.7 ? { take: `pregunta_${n}.1.mp3`, ms: Math.floor(r() * 12_000) } : undefined, points: 100, speedBonus: false, explanation: '', subject: r() < 0.8 ? NAMES[Math.floor(r() * 15)] : undefined, ...extra };
    const options = [0, 1, 2, 3].map((i) => ({ id: `o${i}`, text: NAMES[i], image: null, correct: i === 1 }));
    if (k < 0.55) return { ...base, type: 'single', options } as unknown as Question;
    if (k < 0.7 || 'duel' in extra) return { ...base, type: 'true_false', answer: true } as unknown as Question;
    if (k < 0.85 && !('survival' in extra)) return { ...base, type: 'likely', shame: 100, options: options.map((o) => ({ ...o, correct: false })) } as unknown as Question;
    return { ...base, type: 'number', answer: 7, tolerance: 1, maxDistance: 3, decimals: 0, unit: '', slider: null, ranked: true, timeLimitSec: 30 } as unknown as Question;
  };
  const list = [q({ points: 0 })];
  for (let i = 1; i < 46; i++) list.push(q(i % 3 === 0 ? { wager: true, hint: 'h' } : {}));
  for (let i = 0; i < 32; i++) list.push(q({ duel: true, timeLimitSec: 15 }));
  for (let i = 0; i < 21; i++) list.push(q({ survival: true, timeLimitSec: 15 }));
  return list;
}

function run(seed: number): { phases: Set<string>; steps: number } {
  let s = seed * 7919;
  // mulberry32
  const r = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
  const lives = [3, 2, 2, 2, 2, 1];
  const settings = { ...DEFAULT_SETTINGS, speedWeight: 0, streakBonus: false, readSeconds: 3, leaderboardEvery: 3, wagerMode: 'ladder', startScore: 1000, finalFrom: 31, roster: NAMES, subjectBonus: 100, subjectBonusCap: 400, scoreFloor: 100, duelEvery: 5, duelSteal: 300, duelBetBonus: 100, duelWatchBonus: 50, phaseLives: lives, survivalLives: lives, comebackLast: 5, restAt: [66, 100], restFinal: true, restThanks: true, survivalSuddenAfter: 10, survivalReviveRun: 3, survivalReviveUntil: 10 };
  const doc = quizDocSchema.parse({ title: 'T', description: '', language: 'es', settings, questions: quiz(r) });
  let now = 1_000_000;
  let g: LiveGame = createGame({ pin: '123456', quizId: 1, hostId: 1, doc, now });
  const arrive = (i: number) => join(g, { clientId: `client-${i}`, name: NAMES[i], now });
  const n = 2 + Math.floor(r() * 14);
  for (let i = 0; i < n; i++) arrive(i);
  const wild = r(); // how bad this evening is
  const phases = new Set<string>();
  const mem = newMemory();
  let prev: HostGameState | null = null;
  assert.equal(start(g, now).ok, true);
  let steps = 0;
  for (; steps < 6000 && g.phase !== 'ended'; steps++) {
    now += Math.floor(r() * 4000);
    phases.add(g.phase);
    const ps = [...g.players.values()];
    const p = pick(ps);
    const k = r();
    if (k < 0.05 * wild) setConnected(g, p.id, false, now);
    else if (k < 0.12) setConnected(g, p.id, true, now);
    else if (k < 0.12 + 0.01 * wild) leaveGame(g, p.id, now);
    else if (k < 0.12 + 0.012 * wild && g.players.size > 2) removePlayer(g, p.id, now, false);
    else if (k < 0.15) arrive(Math.floor(r() * 15));
    else if (k < 0.15 + 0.02 * wild) setPaused(g, !g.paused, now);
    else if (k < 0.18) setInterrupt(g, pick(['hold', 'on', null] as const), now);
    else if (k < 0.18 + 0.02 * wild) {
      // The server dies and comes back: the same game, everyone offline until they reconnect.
      const before = rankings(g).map((x) => [x.name, x.score]);
      const back = fromSnapshot(toSnapshot(g));
      assert.ok(back, 'the snapshot reads back');
      restoreAfterRestart(back, now);
      g = back;
      assert.deepEqual(rankings(g).map((x) => [x.name, x.score]).sort(), before.sort());
      now += 5000;
      for (const x of g.players.values()) if (r() < 0.9) setConnected(g, x.id, true, now);
    } else if (g.phase === 'wager') for (const x of ps) submitBet(g, x.id, g.questionIndex, pick([0, 0.5, 1, 7, 'x', null]), now);
    else if (g.phase === 'open') for (const x of ps) r() < 0.6 && submitAnswer(g, x.id, g.questionIndex, pick<unknown>([true, false, ['o1'], ['o0'], 'o1', 7, 99, null, {}, 'zz']), now);
    else if (g.phase === 'duel' && g.duel?.stage === 'pick') pickDuel(g, r() < 0.7 ? (g.duel.picker ?? p.id) : p.id, [pick(ps).id, pick(ps).id], now);
    else if (g.phase === 'duel') for (const x of ps) betDuel(g, x.id, pick(['a', 'b', 'q']), now);
    if (r() < 0.2) setReading(g, r() < 0.9 ? g.questionIndex : 3, pick([0, 250, 4000, 20_000, 1e9, -5, NaN]), now);
    if (r() < 0.002) endPhase(g, now);
    if (r() < 0.25) next(g, now);
    if (g.paused && r() < 0.5) setPaused(g, false, now);
    if (g.deadline !== null && now >= g.deadline) onDeadline(g, now);
    // Everything every screen would be sent.
    const h = hostView(g, now);
    publicView(g, now);
    for (const x of g.players.values()) selfView(g, x);
    JSON.stringify(h);
    detect(prev, h, mem, now);
    prev = h;
    for (const x of g.players.values()) assert.ok(Number.isFinite(x.score) && x.score >= 0, `score of ${x.name}: ${x.score}`);
    if (g.survival) for (const v of Object.values(g.survival.lives)) assert.ok(Number.isInteger(v) && v >= 0, `lives ${v}`);
  }
  assert.equal(g.phase, 'ended', `stuck in ${g.phase} (seed ${seed})`);
  return { phases, steps };
}

test(`the lunch game survives ${GAMES} terrible evenings`, () => {
  const seen = new Set<string>();
  for (let seed = FIRST; seed < FIRST + GAMES; seed++) {
    try {
      run(seed).phases.forEach((x) => seen.add(x));
    } catch (e) {
      throw new Error(`seed ${seed}: ${(e as Error).stack}`);
    }
  }
  for (const x of ['wager', 'intro', 'open', 'reveal', 'leaderboard', 'duel', 'deal', 'map', 'rest', 'survival', 'podium', 'awards']) assert.ok(seen.has(x), `never got to ${x}`);
});
