// Last one standing: after the last question everyone gets lives by their place
// (settings.survivalLives); a wrong answer (or none) costs one, all of them in
// sudden death; when everyone still in gets it wrong nobody loses anything.
// The order they fall in is the final ranking.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Question } from '../../shared/questionTypes';
import { DEFAULT_SETTINGS, type QuizDoc } from '../../shared/schemas/quiz';
import { fromSnapshot, toSnapshot } from './live/checkpoint';
import { createGame, isAlive, join, next, rankings, start, submitAnswer, type LiveGame, type LivePlayer } from './live/engine';
import { publicView, selfView } from './live/views';

const NAMES = ['Ana', 'Bea', 'Cris', 'Dani'];
const tf = (i: number, o: Partial<Question> = {}): Question =>
  ({ id: `t${i}`, type: 'true_false', prompt: `q${i}`, image: null, timeLimitSec: 10, points: 100, speedBonus: false, explanation: '', answer: true, ...o }) as Question;
const lastQ = (i: number, subject?: string) => tf(200 + i, { survival: true, subject });

function game(questions: Question[], o: Partial<QuizDoc['settings']> = {}): LiveGame {
  const settings = { ...DEFAULT_SETTINGS, readSeconds: 0, leaderboardEvery: 10, startScore: 1000, roster: NAMES, survivalLives: [3, 2, 1], survivalSuddenAfter: 0, ...o };
  const doc: QuizDoc = { title: 'Comida', description: '', language: 'es', settings, questions };
  return createGame({ pin: '123456', quizId: 1, hostId: 1, doc, now: 0 });
}

function players(g: LiveGame): LivePlayer[] {
  return NAMES.map((name, i) => {
    const r = join(g, { clientId: `c${i}`, name, now: 0 });
    assert.ok(r.ok);
    return r.player;
  });
}

/** Ana > Bea > Cris > Dani after one normal question (speed breaks the ties: everyone right). */
function toRound(g: LiveGame, ps: LivePlayer[]) {
  start(g, 0);
  ps.forEach((p, i) => assert.ok(submitAnswer(g, p.id, 0, true, 100 + i * 100).ok));
  assert.equal(g.phase, 'reveal');
  next(g, 1500); // the standings the lives come from
  assert.equal(g.phase, 'leaderboard');
  next(g, 2000);
}

/** The current question: `right` decides who answers right; `skip` who doesn't answer at all. */
function play(g: LiveGame, ps: LivePlayer[], right: (p: LivePlayer) => boolean, skip: (p: LivePlayer) => boolean = () => false, at = 5000) {
  // Those out (ghosts) first: nobody waits for them, the question closes once everyone still in has answered.
  const order = [...ps].sort((a, b) => Number(isAlive(g, a.id)) - Number(isAlive(g, b.id)));
  for (const p of order) if (!skip(p)) submitAnswer(g, p.id, g.questionIndex, right(p), at);
  if (g.phase === 'open') next(g, at + 100);
  assert.equal(g.phase, 'reveal');
}

const lives = (g: LiveGame) => Object.fromEntries(publicView(g, 0).survival!.players.map((p) => [p.name, p.lives]));

test('last one standing: lives by place, wrong costs one, all wrong costs nothing, the order they fall is the ranking', () => {
  const g = game([tf(0), lastQ(0), lastQ(1), lastQ(2), lastQ(3), lastQ(4), lastQ(5)]);
  const [ana, bea, cris, dani] = players(g);
  start(g, 0);
  assert.equal(g.doc.questions.length, 1, 'its questions wait apart');
  assert.equal(g.survivalPool.length, 6);
  [ana, bea, cris, dani].forEach((p, i) => assert.ok(submitAnswer(g, p.id, 0, true, 100 + i * 100).ok));
  next(g, 1500);
  assert.equal(g.phase, 'leaderboard', 'after the last question: the standings first…');
  assert.deepEqual(publicView(g, 1500).survivalLives, [3, 2, 1], '…with the lives each place would get');
  next(g, 2000);
  assert.equal(g.phase, 'survival', '…then the round, not the podium');
  assert.equal(publicView(g, 2000).survivalLives, null);
  let s = publicView(g, 2000).survival!;
  assert.equal(s.stage, 'intro');
  // Past the table's end: its last number.
  assert.deepEqual(lives(g), { Ana: 3, Bea: 2, Cris: 1, Dani: 1 });
  next(g, 3000);
  assert.equal(g.phase, 'open');
  assert.equal(publicView(g, 3000).survival!.number, 1);

  // Bea and Cris wrong, Dani doesn't answer (that's wrong too).
  play(g, [ana, bea, cris, dani], (p) => p === ana, (p) => p === dani);
  s = publicView(g, 5200).survival!;
  assert.deepEqual(lives(g), { Ana: 3, Bea: 1, Cris: 0, Dani: 0 });
  assert.deepEqual(Object.fromEntries(s.players.map((p) => [p.name, p.lost])), { Ana: 0, Bea: 1, Cris: 1, Dani: 1 });
  assert.deepEqual(selfView(g, cris).lastResult!.survival, { lives: 0, lost: 1, out: true, ghost: false, immune: false, saved: false });
  assert.equal(selfView(g, bea).lastResult!.points, 0, 'no points move');
  assert.equal(bea.score, 1100);

  // Everyone still in wrong: nobody loses. Cris (out) right: a ghost.
  next(g, 6000);
  play(g, [ana, bea, cris, dani], (p) => p === cris);
  s = publicView(g, 7000).survival!;
  assert.equal(s.saved, true);
  assert.deepEqual(s.ghosts.map((p) => p.name), ['Cris']);
  assert.deepEqual(lives(g), { Ana: 3, Bea: 1, Cris: 0, Dani: 0 });
  assert.deepEqual(selfView(g, cris).lastResult!.survival!.ghost, true);
  assert.equal(g.survival!.ghostRight[cris.id], 1, 'counted for the King of the ghosts');

  // Bea falls: Ana is the last one standing.
  next(g, 8000);
  play(g, [ana, bea, cris, dani], (p) => p === ana);
  next(g, 9000);
  assert.equal(g.phase, 'survival');
  s = publicView(g, 9000).survival!;
  assert.equal(s.stage, 'result');
  assert.equal(s.winner!.name, 'Ana');
  // Bea fell last; Cris and Dani together (Cris had more points).
  assert.deepEqual(rankings(g).map((p) => p.name), ['Ana', 'Bea', 'Cris', 'Dani']);
  next(g, 10000);
  assert.equal(g.phase, 'podium');
  assert.equal(publicView(g, 10000).survival, null);
  assert.equal(publicView(g, 10000).lastStanding, true, 'podiums show no points');
  const king = g.awards.find((a) => a.id === 'ghost_king');
  assert.ok(king, 'King of the ghosts: right answers after falling');
  assert.equal(king.playerId, cris.id);
  assert.deepEqual(publicView(g, 10000).leaderboard!.map((e) => e.name), ['Ana', 'Bea', 'Cris', 'Dani']);
});

test('last one standing: the final ranking beats points; a question about someone still in costs them nothing', () => {
  const g = game([tf(0), lastQ(0, 'Ana'), lastQ(1, 'Dani'), lastQ(2)], { survivalLives: [1] });
  const [ana, bea, cris, dani] = players(g);
  toRound(g, [ana, bea, cris, dani]);
  assert.deepEqual(lives(g), { Ana: 1, Bea: 1, Cris: 1, Dani: 1 });
  next(g, 3000);
  // Not the ones about Ana or Dani (both still in): the one about nobody.
  assert.equal(g.doc.questions[g.questionIndex].id, 't202');
  play(g, [ana, bea, cris, dani], (p) => p === dani || p === cris);
  assert.deepEqual(lives(g), { Ana: 0, Bea: 0, Cris: 1, Dani: 1 });
  // Only questions about Ana (out) and Dani (in) are left: Ana's first.
  next(g, 6000);
  assert.equal(g.doc.questions[g.questionIndex].id, 't200');
  play(g, [ana, bea, cris, dani], () => false);
  assert.equal(publicView(g, 7000).survival!.saved, true);
  // About Dani: she can't lose; Cris wrong loses.
  next(g, 8000);
  assert.equal(g.doc.questions[g.questionIndex].id, 't201');
  play(g, [ana, bea, cris, dani], () => false);
  const s = publicView(g, 9000).survival!;
  assert.equal(s.immune!.name, 'Dani');
  assert.equal(selfView(g, dani).lastResult!.survival!.immune, true);
  assert.deepEqual(lives(g), { Ana: 0, Bea: 0, Cris: 0, Dani: 1 });
  next(g, 10000);
  assert.equal(publicView(g, 10000).survival!.winner!.name, 'Dani', 'Dani was last on points, wins it all');
  assert.equal(rankings(g)[0].name, 'Dani');
});

test('last one standing: sudden death; out of questions → most lives wins; survives a restart', () => {
  const g = game([tf(0), lastQ(0), lastQ(1), lastQ(2)], { survivalLives: [3, 3, 2, 2], survivalSuddenAfter: 1 });
  const [ana, bea, cris, dani] = players(g);
  toRound(g, [ana, bea, cris, dani]);
  next(g, 3000);
  assert.equal(publicView(g, 3000).survival!.sudden, false);
  play(g, [ana, bea, cris, dani], (p) => p !== cris);
  assert.equal(publicView(g, 5500).survival!.suddenNext, true, 'said at the last reveal before it');
  assert.deepEqual(lives(g), { Ana: 3, Bea: 3, Dani: 2, Cris: 1 });
  next(g, 6000);
  assert.equal(publicView(g, 6000).survival!.suddenNext, false);
  assert.equal(publicView(g, 6000).survival!.sudden, true, 'from the question after survivalSuddenAfter');
  // A restart mid-round keeps it.
  const back = fromSnapshot(toSnapshot(g))!;
  assert.deepEqual(back.survival, g.survival);
  assert.equal(back.survivalPool.length, 1);
  play(g, [ana, bea, cris, dani], (p) => p === ana || p === bea);
  assert.deepEqual(lives(g), { Ana: 3, Bea: 3, Cris: 0, Dani: 0 }, 'a wrong answer costs every life left');
  next(g, 8000);
  play(g, [ana, bea, cris, dani], () => true);
  next(g, 9000);
  // No questions left with two still in: lives, then points (Ana was faster in the first question).
  const s = publicView(g, 9000).survival!;
  assert.equal(s.stage, 'result');
  assert.equal(s.winner!.name, 'Ana');
});

test('last one standing: off (no lives) → its questions are never played', () => {
  const g = game([tf(0), lastQ(0)], { survivalLives: [] });
  const ps = players(g);
  start(g, 0);
  ps.forEach((p) => assert.ok(submitAnswer(g, p.id, 0, true, 100).ok));
  next(g, 1500);
  assert.equal(g.phase, 'podium', 'straight to the podium, no standings in between');
  assert.equal(g.doc.questions.length, 1);
});

test('last one standing: those who fall on the same question are ranked by their points', () => {
  const g = game([tf(0), lastQ(0), lastQ(1), lastQ(2)], { survivalLives: [1] });
  const ps = players(g);
  const [ana, bea, cris, dani] = ps;
  toRound(g, ps);
  // Cris came into the round ahead of Dani; give Dani more points before they fall together.
  cris.score = 500;
  dani.score = 900;
  for (let t = 3000; g.phase !== 'open' && t < 20000; t += 1000) next(g, t);
  assert.equal(g.phase, 'open');
  play(g, ps, (p) => p === ana || p === bea);
  assert.equal(isAlive(g, cris.id), false);
  assert.equal(isAlive(g, dani.id), false);
  assert.deepEqual(rankings(g).slice(2).map((p) => p.name), ['Dani', 'Cris'], 'same question: more points first');
});

test('the lobby already says there is a last-one-standing round (the big screen explains it), only when there is', () => {
  assert.deepEqual(publicView(game([tf(0), lastQ(0)]), 0).survivalLives, [3, 2, 1]);
  assert.equal(publicView(game([tf(0)]), 0).survivalLives, null, 'no questions for it');
  assert.equal(publicView(game([tf(0), lastQ(0)], { survivalLives: [] }), 0).survivalLives, null, 'switched off');
});

test('a ghost comes back once, with one life, after three right in a row; and is waited for meanwhile', () => {
  const g = game([tf(0), ...Array.from({ length: 14 }, (_, i) => lastQ(i))], { survivalLives: [9, 9, 9, 1], survivalReviveRun: 3, survivalReviveUntil: 10 });
  const ps = players(g);
  const [ana, bea, cris, dani] = ps;
  toRound(g, ps);
  next(g, 3000);
  const step = (daniRight: boolean) => {
    play(g, ps, (p) => (p === dani ? daniRight : true));
    const seen = publicView(g, 5200).survival!.players.find((p) => p.name === 'Dani')!;
    const mine = selfView(g, dani).lastResult!.survival!;
    next(g, 5300);
    return { lives: seen.lives, run: seen.run, back: seen.back, out: seen.outAt, mine: mine.back };
  };
  assert.deepEqual(step(false), { lives: 0, run: 0, back: false, out: 1, mine: undefined }, 'falls at the first');
  // Everyone still in has answered, but the ghost can come back: the question waits for them.
  for (const p of [ana, bea, cris]) submitAnswer(g, p.id, g.questionIndex, true, 5000);
  assert.equal(g.phase, 'open');
  submitAnswer(g, dani.id, g.questionIndex, true, 5100);
  assert.equal(g.phase, 'reveal');
  next(g, 5300);
  assert.equal(step(true).run, 2);
  assert.equal(step(false).run, 0, 'a wrong one starts over');
  step(true);
  step(true);
  // A restart in the middle keeps the streak.
  assert.deepEqual(fromSnapshot(toSnapshot(g))!.survival!.run, g.survival!.run);
  assert.deepEqual(step(true), { lives: 1, run: null, back: true, out: null, mine: true }, 'back');
  assert.ok(isAlive(g, dani.id));
  const again = step(false);
  assert.equal(again.lives, 0);
  assert.equal(again.run, null, 'only once');
  for (let k = 0; k < 3; k++) step(true);
  assert.ok(!isAlive(g, dani.id));
});

test('no way back when there are not enough questions left for it, nor without the setting', () => {
  for (const o of [{ survivalReviveRun: 3, survivalReviveUntil: 3 }, {}]) {
    const g = game([tf(0), ...Array.from({ length: 8 }, (_, i) => lastQ(i))], { survivalLives: [9, 9, 9, 1], ...o });
    const ps = players(g);
    const dani = ps[3];
    toRound(g, ps);
    next(g, 3000);
    for (let k = 0; k < 6; k++) {
      play(g, ps, (p) => p !== dani || k > 0);
      assert.equal(publicView(g, 5200).survival!.players.find((p) => p.name === 'Dani')!.run, null);
      next(g, 5300);
    }
    assert.ok(!isAlive(g, dani.id));
  }
});
