// Two deals of lives (settings.phaseLives): by place at the end of each phase, points level again
// for the second, a comeback life, and the map at the start, after duels and after each deal.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Question } from '../../shared/questionTypes';
import { DEFAULT_SETTINGS } from '../../shared/schemas/quiz';
import { createGame, end, endPhase, join, next, setFilm, FILM_MAX_MS, setInterrupt, INTERRUPT_MAX_MS, setPaused, start, submitAnswer, type LiveGame } from './live/engine';
import { REST_MS } from '../../shared/protocol';
import { publicView, selfView } from './live/views';

const NAMES = ['Ana', 'Bea', 'Cris', 'Dani', 'Eva', 'Fran'];
const tf = (n: number, extra: object = {}) =>
  ({ id: `q${n}`, type: 'true_false', prompt: `Q${n}`, image: null, timeLimitSec: 20, points: 100, speedBonus: false, explanation: '', answer: true, ...extra }) as unknown as Question;

function game(questions: Question[], o: object = {}): LiveGame {
  const settings = { ...DEFAULT_SETTINGS, readSeconds: 0, leaderboardEvery: 99, startScore: 1000, roster: NAMES, survivalLives: [3, 2, 2, 1], phaseLives: [3, 2, 2, 1], comebackLast: 2, finalFrom: 3, survivalSuddenAfter: 0, ...o };
  const g = createGame({ pin: '123456', quizId: 1, hostId: 1, doc: { title: 'T', description: '', language: 'es', settings, questions } as never, now: 0 });
  NAMES.forEach((name, i) => join(g, { clientId: `c${i}`, name, now: i }));
  return g;
}
const p = (g: LiveGame, name: string) => [...g.players.values()].find((x) => x.name === name)!;
let now = 1000;
const go = (g: LiveGame) => next(g, (now += 1000));
/** Plays the open question: these are right, in this order (the faster is ahead on a tie). */
function play(g: LiveGame, right: string[]) {
  assert.equal(g.phase, 'open');
  const t = now;
  right.forEach((n, i) => submitAnswer(g, p(g, n).id, g.questionIndex, true, t + 100 * (i + 1)));
  for (const n of NAMES) if (!right.includes(n)) submitAnswer(g, p(g, n).id, g.questionIndex, false, t + 900);
  if (g.phase === 'open') go(g);
  assert.equal(g.phase, 'reveal');
}
const quiz = () => [tf(0), tf(1), tf(2), tf(3), tf(10, { survival: true }), tf(11, { survival: true })];

test('two deals: lives by place, level points in between, a comeback life, then the round with both', () => {
  const g = game(quiz());
  start(g, now);
  assert.equal(g.phase, 'map', 'the map first');
  let j = publicView(g, now).journey!;
  assert.deepEqual([j.phase, j.closed, j.totals, j.lives], [1, 0, [2, 2], [3, 2, 2, 1]]);
  go(g);
  play(g, ['Ana', 'Bea', 'Cris', 'Dani']);
  go(g);
  play(g, ['Ana', 'Bea', 'Cris']);
  go(g);
  assert.equal(g.phase, 'leaderboard', 'the standings, whatever leaderboardEvery');
  assert.deepEqual(publicView(g, now).survivalLives, [3, 2, 2, 1]);
  go(g);
  assert.equal(g.phase, 'deal');
  let d = publicView(g, now).deal!;
  assert.deepEqual(d.rows.map((r) => [r.name, r.had, r.gained]), [['Ana', 0, 3], ['Bea', 0, 2], ['Cris', 0, 2], ['Dani', 0, 1], ['Eva', 0, 1], ['Fran', 0, 1]]);
  assert.equal(d.rows[0].score, 1200, 'the points it was won with');
  assert.ok([...g.players.values()].every((x) => x.score === 1000), 'level again');
  go(g);
  assert.equal(g.phase, 'map');
  j = publicView(g, now).journey!;
  assert.deepEqual([j.phase, j.closed], [2, 0]);
  go(g);
  play(g, ['Fran', 'Ana', 'Dani']);
  assert.equal(publicView(g, now).journey!.closed, 1);
  go(g);
  play(g, ['Fran', 'Ana']);
  go(g);
  go(g);
  d = publicView(g, now).deal!;
  assert.equal(d.number, 2);
  assert.deepEqual(d.rows.slice(0, 3).map((r) => [r.name, r.had, r.gained, r.comeback]), [['Fran', 1, 4, true], ['Ana', 3, 2, false], ['Dani', 1, 2, false]]);
  assert.equal(p(g, 'Ana').score, 1400, 'both phases count for the medals');
  assert.equal(publicView(g, now).survivalLives, null);
  go(g);
  assert.equal(publicView(g, now).journey!.phase, 3);
  go(g);
  assert.equal(g.phase, 'survival');
  assert.deepEqual([g.survival!.start[p(g, 'Fran').id], g.survival!.start[p(g, 'Ana').id], g.survival!.start[p(g, 'Eva').id]], [5, 5, 2]);
});

test('two deals: whoever lost nearly everything in both phases ends on the floor, never below nothing', () => {
  const g = game(quiz(), { scoreFloor: 100 });
  start(g, now);
  while (g.phase !== 'deal') go(g);
  g.deals!.banked[p(g, 'Eva').id] = 150;
  // 150 points in the first phase, 300 in the second: 300 + 150 - 1000.
  p(g, 'Eva').score = 300;
  go(g);
  while (g.phase !== 'deal') go(g);
  assert.equal(g.deals!.number, 2);
  assert.equal(p(g, 'Eva').score, 100);
  assert.ok([...g.players.values()].every((x) => x.score >= 100), [...g.players.values()].map((x) => x.score).join());
});

test('two deals: ending early in the second phase keeps the first one\'s points', () => {
  const g = game(quiz());
  start(g, now);
  go(g);
  play(g, ['Ana']);
  go(g);
  play(g, ['Ana']);
  go(g), go(g), go(g), go(g);
  assert.equal(p(g, 'Ana').score, 1000);
  end(g, now);
  assert.equal(p(g, 'Ana').score, 1200);
  assert.equal(p(g, 'Bea').score, 1000);
  end(g, now);
  assert.equal(p(g, 'Ana').score, 1200, 'only once');
});

test('two deals: the map after a duel, and when the next one comes', () => {
  const g = game([tf(0), tf(1), tf(2), tf(3), tf(4), ...[20, 21, 22, 23, 24, 25].map((n) => tf(n, { duel: true })), tf(10, { survival: true })], { duelEvery: 2, finalFrom: 4 });
  start(g, now);
  let j = publicView(g, now).journey!;
  assert.deepEqual([j.nextDuel, j.duels, j.totals], [2, [[2], []], [3, 2]]);
  go(g);
  play(g, ['Ana']);
  assert.equal(publicView(g, now).journey!.nextDuel, 1);
  assert.equal(publicView(g, now).journey!.number, 1, 'still the first, at its reveal');
  go(g);
  play(g, ['Ana']);
  go(g); // the pick
  assert.equal(g.phase, 'duel');
  go(g); // picked by the server
  go(g); // the VS → its questions
  for (let k = 0; k < 14 && g.duel; k++) go(g);
  assert.equal(g.phase, 'leaderboard');
  go(g);
  assert.equal(g.phase, 'map');
  j = publicView(g, now).journey!;
  assert.deepEqual([j.phase, j.closed, j.totals, j.nextDuel], [1, 2, [3, 2], null], 'duel questions don\'t count');
  go(g);
  assert.equal(g.phase, 'open');
  assert.equal(g.questionIndex, g.doc.settings.finalFrom! - 2, 'the first phase\'s last question');
});

test('one deal only: no map, no deal', () => {
  for (const o of [{ phaseLives: [] }, { finalFrom: 0 }, { survivalLives: [] }]) {
    const g = game(quiz(), o);
    start(g, now);
    assert.equal(g.phase, 'open');
    assert.equal(publicView(g, now).journey, null);
    assert.equal(selfView(g, p(g, 'Ana')).score, 1000);
  }
});

test('breaks: after their share of the first phase and after its deal, a minute nobody can skip', () => {
  const g = game([...quiz().slice(0, 3), tf(4), ...quiz().slice(3)], { finalFrom: 4, restAt: [66, 100] });
  start(g, now);
  let j = publicView(g, now).journey!;
  assert.deepEqual([j.totals, j.rests, j.nextRest], [[3, 2], [[2], [0]], 2]);
  go(g);
  play(g, ['Ana']);
  go(g);
  play(g, ['Ana']);
  go(g);
  assert.equal(g.phase, 'rest');
  const { number, endsAt } = publicView(g, now).rest!;
  assert.deepEqual([number, endsAt], [1, now + REST_MS]);
  assert.equal(next(g, endsAt - 1).ok, false);
  assert.equal(g.phase, 'rest');
  // A pause stops its clock too.
  setPaused(g, true, now + 1000);
  setPaused(g, false, now + 11_000);
  assert.equal(publicView(g, now).rest!.endsAt, endsAt + 10_000);
  assert.equal(next(g, endsAt).ok, false);
  now = endsAt + 10_000;
  go(g);
  assert.equal(g.phase, 'map');
  go(g);
  play(g, ['Ana']);
  go(g);
  go(g);
  assert.equal(g.phase, 'deal');
  go(g);
  assert.deepEqual([g.phase, publicView(g, now).rest!.number], ['rest', 2]);
  now += REST_MS;
  go(g);
  assert.equal(g.phase, 'map');
  j = publicView(g, now).journey!;
  assert.deepEqual([j.phase, j.nextRest], [2, null]);
  go(g);
  assert.equal(g.phase, 'open');
});

test('breaks: one before the last-one-standing round and a last one, with the winner and the last, after the awards', () => {
  const g = game(quiz(), { finalFrom: 4, restFinal: true, restThanks: true });
  start(g, now);
  const seen: string[] = [];
  for (let i = 0; i < 80 && g.phase !== 'ended'; i++) {
    if (g.phase === 'intro' || g.phase === 'open') play(g, ['Ana']);
    if (g.phase === 'rest') {
      const v = publicView(g, now);
      seen.push(v.rest!.kind);
      assert.equal(next(g, now).ok, false);
      if (v.rest!.kind === 'thanks') {
        assert.equal(v.leaderboard![0].name, 'Ana');
        assert.ok(v.leaderboard!.length > 1);
      } else assert.equal(v.leaderboard, null);
      now += REST_MS;
    }
    if (g.phase === 'deal' && g.deals?.number === 2) seen.push('deal 2');
    if (g.phase === 'survival' && seen.at(-1) !== 'lava') seen.push('lava');
    if (g.phase === 'awards' && seen.at(-1) !== 'awards') seen.push('awards');
    go(g);
  }
  assert.equal(g.phase, 'ended');
  assert.deepEqual(seen.filter((x) => x !== 'awards'), ['deal 2', 'final', 'lava', 'thanks']);
});

test('an interruption holds the game: nobody goes on until it is over (or the big screen never says so)', () => {
  const g = game(quiz());
  setInterrupt(g, 'hold', now);
  assert.equal(g.interrupt, null, 'only on the map or in a break');
  start(g, now);
  assert.equal(g.phase, 'map');
  setInterrupt(g, 'hold', now);
  assert.equal(publicView(g, now).interrupted, false, 'still a surprise');
  assert.equal(next(g, now).ok, false);
  setInterrupt(g, 'on', now + 5000);
  assert.equal(publicView(g, now).interrupted, true);
  assert.equal(next(g, now + 60_000).ok, false);
  setInterrupt(g, null, now + 61_000);
  assert.equal(publicView(g, now).interrupted, false);
  go(g);
  assert.notEqual(g.phase, 'map');
  const h = game(quiz());
  start(h, now);
  setInterrupt(h, 'on', now);
  assert.equal(next(h, now + INTERRUPT_MAX_MS - 1).ok, false);
  assert.equal(next(h, now + INTERRUPT_MAX_MS).ok, true, 'never stuck for good');
});

test('the map comes halfway through the second phase, once, even with no duels', () => {
  const g = game([tf(0), tf(1), tf(2), tf(3), tf(4), tf(5), tf(10, { survival: true })], { finalFrom: 3 });
  start(g, now);
  const maps: string[] = [];
  for (let i = 0; i < 40 && g.phase !== 'survival'; i++) {
    if (g.phase === 'open') play(g, ['Ana']);
    if (g.phase === 'map') {
      const j = publicView(g, now).journey!;
      maps.push(`${j.phase}:${j.closed}`);
    }
    go(g);
  }
  assert.deepEqual(maps, ['1:0', '2:0', '2:2', '3:0']);
});

/** On (with Next, everyone right) until this screen. */
function until(g: LiveGame, phase: string, max = 60) {
  for (let i = 0; i < max && g.phase !== phase; i++) {
    if (g.phase === 'open') play(g, NAMES);
    else {
      if (g.phase === 'rest') now += REST_MS;
      go(g);
    }
  }
  assert.equal(g.phase, phase);
}
const long = (o: object = {}) => game([...Array.from({ length: 24 }, (_, i) => tf(i)), tf(90, { survival: true }), tf(91, { survival: true })], { finalFrom: 13, restAt: [50, 100], ...o });

test('ending a phase early: this question is its last, then its lives, one break, and the second phase whole', () => {
  const g = long();
  assert.equal(endPhase(g, now).ok, false, 'not in the lobby');
  start(g, now);
  go(g);
  play(g, ['Ana']);
  go(g);
  assert.equal(g.questionIndex, 1);
  assert.ok(endPhase(g, now).ok);
  assert.ok(endPhase(g, now).ok, 'twice is the same');
  let j = publicView(g, now).journey!;
  assert.deepEqual([j.ending, j.number, j.totals], [true, 2, [2, 12]]);
  assert.equal(g.phase, 'open', 'the question on screen is still played');
  play(g, ['Ana', 'Bea']);
  go(g);
  assert.equal(g.phase, 'leaderboard');
  go(g);
  assert.equal(g.phase, 'deal');
  go(g);
  assert.equal(g.phase, 'rest');
  now += REST_MS;
  go(g);
  assert.equal(g.phase, 'map', 'one break, not the two it jumped over');
  j = publicView(g, now).journey!;
  assert.deepEqual([j.phase, j.ending, j.closed], [2, false, 0]);
  go(g);
  assert.equal(g.doc.questions[g.questionIndex].id, 'q12', 'the second phase from its first question');
  // …and the second one too.
  play(g, ['Eva']);
  assert.ok(endPhase(g, now).ok);
  go(g);
  assert.equal(g.phase, 'leaderboard');
  go(g);
  assert.equal(publicView(g, now).deal!.number, 2);
  until(g, 'survival');
  assert.equal(endPhase(g, now).ok, false, 'not in the last round');
});

test('ending a phase between questions: the next one is its last (a phase always has one)', () => {
  const g = long();
  start(g, now);
  assert.equal(g.phase, 'map');
  assert.ok(endPhase(g, now).ok);
  until(g, 'deal');
  assert.equal(g.questionIndex, 0);
  assert.ok(endPhase(g, now).ok, 'on the lives of the first: that is the second phase');
  go(g);
  until(g, 'deal');
  assert.equal(g.questionIndex, 1);
  assert.equal(g.deals!.number, 2);
  until(g, 'survival');
});

test('the opening film: phones are told to look up, only in the lobby and never for good', () => {
  const g = game(quiz());
  assert.equal(publicView(g, now).film, false);
  setFilm(g, true, now);
  assert.equal(publicView(g, now).film, true);
  assert.equal(publicView(g, now + FILM_MAX_MS).film, false, 'a big screen that never says it ended');
  setFilm(g, false, now);
  assert.equal(publicView(g, now).film, false);
  setFilm(g, true, now);
  start(g, now);
  assert.equal(publicView(g, now).film, false, 'the game started: no film');
  setFilm(g, true, now);
  assert.equal(g.filmUntil, null);
});
