// Duels: after every `duelEvery` questions the leader picks two players (those
// who haven't duelled first) for a 1 v 1, best of 3, on the quiz's duel
// questions (never about either of them). Only the two answer, the others back
// one of them; the winner takes `duelSteal` points from the loser.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Question } from '../../shared/questionTypes';
import { DEFAULT_SETTINGS, type QuizDoc } from '../../shared/schemas/quiz';
import { DUEL_MAX_QUESTIONS } from '../../shared/protocol';
import { fromSnapshot, toSnapshot } from './live/checkpoint';
import { betDuel, createGame, join, next, onDeadline, pickDuel, start, submitAnswer, type LiveGame, type LivePlayer } from './live/engine';
import { publicView, selfView } from './live/views';
import { loadAvatarPack } from './live/avatars';
import fs from 'fs';
import os from 'os';
import path from 'path';

const NAMES = ['Ana', 'Bea', 'Cris', 'Dani', 'Eli'];
const tf = (i: number, o: Partial<Question> = {}): Question =>
  ({ id: `t${i}`, type: 'true_false', prompt: `q${i}`, image: null, timeLimitSec: 10, points: 100, speedBonus: false, explanation: '', answer: true, ...o }) as Question;
const duelQ = (i: number, subject?: string) => tf(100 + i, { duel: true, subject, wager: true, hint: 'x' });

function game(questions: Question[], o: Partial<QuizDoc['settings']> = {}): LiveGame {
  const settings = { ...DEFAULT_SETTINGS, readSeconds: 0, leaderboardEvery: 10, startScore: 1000, roster: NAMES, duelEvery: 2, duelSteal: 300, duelBetBonus: 100, ...o };
  const doc: QuizDoc = { title: 'Comida', description: '', language: 'es', settings, questions };
  return createGame({ pin: '123456', quizId: 1, hostId: 1, doc, now: 0, awards: [] });
}

function players(g: LiveGame, n = NAMES.length): LivePlayer[] {
  return NAMES.slice(0, n).map((name, i) => {
    const r = join(g, { clientId: `c${i}`, name, now: 0 });
    assert.ok(r.ok);
    return r.player;
  });
}

/** Everyone answers the current (normal) question: `right` decides who's right. */
function answerAll(g: LiveGame, ps: LivePlayer[], right: (p: LivePlayer, i: number) => boolean, at: number) {
  ps.forEach((p, i) => assert.ok(submitAnswer(g, p.id, g.questionIndex, right(p, i), at).ok));
}

test('duels: pool kept apart, the leader picks, only the two answer, the winner steals', () => {
  const g = game([tf(0), tf(1), tf(2), tf(3), duelQ(0, 'Ana'), duelQ(1), duelQ(2), duelQ(3)]);
  const [ana, bea, cris, dani, eli] = players(g);
  start(g, 0);
  assert.equal(g.doc.questions.length, 4, 'duel questions wait apart');
  assert.equal(g.duelPool.length, 4);
  // Two questions; Ana leads (only one right on the first).
  answerAll(g, [ana, bea, cris, dani, eli], (_, i) => i === 0, 1000);
  next(g, 2000);
  answerAll(g, [ana, bea, cris, dani, eli], () => true, 3000);
  next(g, 4000);
  assert.equal(g.phase, 'duel', 'a duel after duelEvery questions');
  let d = publicView(g, 4000).duel!;
  assert.equal(d.stage, 'pick');
  assert.equal(d.picker!.name, 'Ana', 'the leader picks');
  assert.equal(d.eligible.length, 5);

  assert.deepEqual(pickDuel(g, bea.id, [cris.id, dani.id], 4100), { ok: false, error: 'forbidden' }, 'only the leader');
  assert.deepEqual(pickDuel(g, ana.id, [cris.id], 4100), { ok: false, error: 'bad_request' }, 'two players');
  assert.ok(pickDuel(g, ana.id, [ana.id, bea.id], 4200).ok, 'the leader may pick herself');
  d = publicView(g, 4200).duel!;
  assert.deepEqual([d.stage, d.a!.name, d.b!.name], ['vs', 'Ana', 'Bea']);

  // The others back a side; the duellists can't.
  assert.deepEqual(betDuel(g, ana.id, 'a', 4300), { ok: false, error: 'forbidden' });
  assert.ok(betDuel(g, cris.id, 'a', 4300).ok);
  assert.ok(betDuel(g, dani.id, 'b', 4300).ok);
  assert.equal(selfView(g, cris).duelBet, 'a');
  assert.deepEqual(publicView(g, 4300).duel!.bets, { a: 1, b: 1 });
  // Duel bets are public: who backs whom, in order, for the big screen's faces.
  const shown = publicView(g, 4300).duel!;
  assert.deepEqual([shown.backers.a.map((x) => x.name), shown.backers.b.map((x) => x.name)], [['Cris'], ['Dani']]);
  assert.equal(shown.backers.a[0].person, 'Cris', 'with their guest-list name (their avatar)');
  assert.deepEqual([shown.a!.rank, shown.a!.score, shown.stake], [1, 1200, 300], 'place and points of each, and the steal');
  assert.ok(betDuel(g, eli.id, 'b', 4400).ok);
  // Everyone has backed someone: the first duel question opens, never the one about Ana.
  assert.equal(g.phase, 'open');
  assert.equal(g.questionIndex, 2);
  assert.equal(g.doc.questions[2].id, 't101', 'not the question about a duellist');
  assert.equal(g.doc.questions[2].wager, false, 'no bet inside a duel');
  assert.deepEqual(submitAnswer(g, cris.id, 2, true, 4500), { ok: false, error: 'not_dueling' });

  // Point 1: both right, Bea faster. Point 2: Bea only.
  assert.ok(submitAnswer(g, bea.id, 2, true, 4500).ok);
  assert.ok(submitAnswer(g, ana.id, 2, true, 4900).ok);
  assert.equal(g.phase, 'reveal', 'closes when both answered');
  assert.equal(publicView(g, 5000).duel!.point, 'b');
  next(g, 6000);
  assert.equal(g.phase, 'open');
  assert.equal(g.questionIndex, 3);
  assert.ok(submitAnswer(g, ana.id, 3, false, 6500).ok);
  assert.ok(submitAnswer(g, bea.id, 3, true, 6600).ok);
  next(g, 7000);
  assert.equal(g.phase, 'duel');
  d = publicView(g, 7000).duel!;
  assert.deepEqual([d.stage, d.winner, d.steal, d.a!.wins, d.b!.wins], ['result', 'b', 300, 0, 2], '2–0 in two questions');
  const anaBefore = 1100 + 100; // two right answers
  assert.equal(ana.score, anaBefore - 300);
  assert.equal(bea.score, 1100 + 300);
  assert.equal(dani.score, 1100 + 100, 'backed the winner');
  assert.equal(cris.score, 1100, 'backed the loser: nothing lost');
  assert.equal(selfView(g, bea).lastResult!.duel!.role, 'won');
  assert.equal(selfView(g, cris).lastResult!.duel!.role, 'bet_lost');

  next(g, 8000);
  assert.equal(g.phase, 'leaderboard');
  assert.equal(publicView(g, 8000).leaderboard!.find((e) => e.name === 'Bea')!.gained, 300);
  next(g, 9000);
  assert.equal(g.phase, 'open');
  assert.equal(g.doc.questions[g.questionIndex].id, 't2', 'back to the normal questions');
  assert.equal(g.duel, null);
});

test('duels: those who haven’t duelled first; the last one is set, the leader picks the rival', () => {
  const g = game([tf(0), tf(1), tf(2), tf(3), tf(4), tf(5), tf(6)], { duelEvery: 1 });
  g.doc.questions.push(...Array.from({ length: 15 }, (_, i) => duelQ(i)));
  const ps = players(g);
  start(g, 0);
  let t = 0;
  const duelled = new Set<string>();
  for (let k = 0; k < 3; k++) {
    answerAll(g, ps, (_, i) => i === 0, (t += 1000));
    next(g, (t += 1000));
    assert.equal(g.phase, 'duel');
    const d = publicView(g, t).duel!;
    assert.equal(d.picker!.playerId, ps[0].id);
    if (k < 2) {
      assert.equal(d.fixed, null);
      assert.ok(d.eligible.every((p) => !duelled.has(p.playerId)), 'nobody twice before everyone once');
      const two = d.eligible.slice(0, 2).map((p) => p.playerId);
      assert.ok(pickDuel(g, ps[0].id, two, (t += 100)).ok);
      two.forEach((id) => duelled.add(id));
    } else {
      const last = ps.find((p) => !duelled.has(p.id))!;
      assert.equal(d.fixed!.playerId, last.id, 'the one left duels for sure');
      assert.ok(!d.eligible.some((p) => p.playerId === last.id));
      assert.ok(pickDuel(g, ps[0].id, [d.eligible[0].playerId], (t += 100)).ok, 'only the rival is picked');
      assert.equal(publicView(g, t).duel!.a!.playerId, last.id);
    }
    // Nobody answers anything: every question runs out, the duel ends a draw after the most questions.
    onDeadline(g, (t += 20_000)); // VS over
    for (let q = 0; q < DUEL_MAX_QUESTIONS; q++) {
      assert.equal(g.phase, 'open');
      onDeadline(g, (t += 20_000));
      assert.equal(g.phase, 'reveal');
      next(g, (t += 100));
    }
    const d2 = publicView(g, t).duel!;
    assert.deepEqual([d2.stage, d2.winner, d2.steal], ['result', null, 0], 'a draw: nothing moves');
    next(g, (t += 100)); // board
    next(g, (t += 100)); // next normal question
  }
});

test('duels: nobody picks in time → the server picks; survives a restart', () => {
  const g = game([tf(0), tf(1), tf(2)], { duelEvery: 1 });
  g.doc.questions.push(duelQ(0), duelQ(1), duelQ(2));
  const ps = players(g, 3);
  start(g, 0);
  answerAll(g, ps, () => true, 1000);
  next(g, 2000);
  assert.equal(g.phase, 'duel');
  onDeadline(g, 2000 + 31_000);
  const d = publicView(g, 33_000).duel!;
  assert.equal(d.stage, 'vs');
  assert.ok(d.a && d.b && d.a.playerId !== d.b.playerId);

  const back = fromSnapshot(toSnapshot(g))!;
  assert.ok(back);
  assert.equal(back.duel!.stage, 'vs');
  assert.equal(back.duelPool.length, 3);
  assert.deepEqual(back.duelled.sort(), [d.a!.playerId, d.b!.playerId].sort());
});

test('duels: the final phase still starts at the same normal question', () => {
  const g = game([tf(0), tf(1), tf(2), tf(3)], { duelEvery: 1, finalFrom: 3 });
  g.doc.questions.push(duelQ(0), duelQ(1));
  const ps = players(g, 2);
  start(g, 0);
  answerAll(g, ps, () => true, 1000);
  next(g, 2000);
  assert.ok(pickDuel(g, ps[0].id, [ps[0].id, ps[1].id], 2100).ok);
  onDeadline(g, 30_000);
  assert.equal(g.doc.settings.finalFrom, 4, 'one duel question in before it');
  assert.ok(submitAnswer(g, ps[0].id, g.questionIndex, true, 30_100).ok);
  assert.ok(submitAnswer(g, ps[1].id, g.questionIndex, true, 30_200).ok);
  next(g, 31_000);
  assert.equal(g.doc.settings.finalFrom, 5);
});

test('duels: off (duelEvery 0) → duel questions are never played', () => {
  const g = game([tf(0), tf(1), duelQ(0)], { duelEvery: 0 });
  const ps = players(g, 2);
  start(g, 0);
  assert.equal(g.doc.questions.length, 2);
  answerAll(g, ps, () => true, 1000);
  next(g, 2000);
  assert.equal(g.phase, 'open');
  assert.equal(g.questionIndex, 1);
});

test('avatar packs: read from the data folder by name, nothing for a bad name or a broken file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dq-av-'));
  fs.writeFileSync(path.join(dir, 'comida.json'), JSON.stringify({ people: { Ana: { id: 'ana' } } }));
  fs.writeFileSync(path.join(dir, 'roto.json'), '{ no');
  assert.deepEqual(loadAvatarPack(dir, 'comida'), { people: { Ana: { id: 'ana' } } });
  assert.equal(loadAvatarPack(dir, '../comida'), null, 'only plain names');
  assert.equal(loadAvatarPack(dir, 'roto'), null);
  assert.equal(loadAvatarPack(dir, 'nada'), null);
  assert.equal(loadAvatarPack(undefined, 'comida'), null);
});

test('duels: the others may play along (duelWatchBonus): points when right, nothing in the duel', () => {
  const g = game([tf(0), tf(1), duelQ(0), duelQ(1), duelQ(2), tf(2)], { duelWatchBonus: 50 });
  const [ana, bea, cris, dani, eli] = players(g);
  start(g, 0);
  for (let k = 0; k < 2; k++) {
    answerAll(g, [ana, bea, cris, dani, eli], (_, i) => i === 0, 1000 + k * 2000);
    next(g, 2000 + k * 2000);
  }
  assert.equal(g.phase, 'duel');
  assert.ok(pickDuel(g, ana.id, [ana.id, bea.id], 4200).ok);
  assert.equal(publicView(g, 4200).duel!.watchBonus, 50);
  next(g, 4300); // VS → its first question
  assert.equal(g.phase, 'open');
  const before = cris.score;
  // The two answer first: the question waits for the others.
  assert.ok(submitAnswer(g, ana.id, g.questionIndex, true, 5000).ok);
  assert.ok(submitAnswer(g, bea.id, g.questionIndex, false, 5100).ok);
  assert.equal(g.phase, 'open');
  assert.ok(submitAnswer(g, cris.id, g.questionIndex, true, 5200).ok);
  assert.ok(submitAnswer(g, dani.id, g.questionIndex, false, 5300).ok);
  assert.ok(submitAnswer(g, eli.id, g.questionIndex, true, 4900).ok);
  assert.equal(g.phase, 'reveal');
  // Eli answered fastest and right: the point is still Ana's.
  assert.equal(publicView(g, 5400).duel!.point, 'a');
  assert.equal(cris.score, before + 50);
  assert.equal(selfView(g, cris).lastResult!.points, 50);
  assert.equal(selfView(g, dani).lastResult!.points, 0);
  assert.equal(publicView(g, 5400).reveal!.answered, 5);
});

test('subject bonus: capped by subjectBonusCap', () => {
  const g = game([tf(0, { subject: 'Ana' })], { subjectBonusCap: 250, duelEvery: 0 });
  const [ana, bea, cris, dani, eli] = players(g);
  start(g, 0);
  // Nobody gets it right: 4 fooled × 100 would be 400.
  answerAll(g, [ana, bea, cris, dani, eli], () => false, 1000);
  assert.equal(g.phase, 'reveal');
  assert.equal(ana.score, 1250);
  assert.deepEqual(publicView(g, 1000).reveal!.fooled, { name: 'Ana', points: 250, fooled: 4 });
});

test('subject bonus with subjectAlways: so much per player who gets it wrong, even if others get it right', () => {
  const run = (right: number, silent = 0) => {
    const g = game([tf(0, { subject: 'Ana' })], { subjectBonus: 25, subjectAlways: true, duelEvery: 0 });
    const [ana, ...others] = players(g);
    start(g, 0);
    answerAll(g, [ana, ...others.slice(silent)], (p) => p !== ana && others.indexOf(p) >= others.length - right, 1000);
    if (silent) onDeadline(g, 60_000);
    assert.equal(g.phase, 'reveal');
    return { won: ana.score - 1000, fooled: publicView(g, 60_000).reveal!.fooled };
  };
  assert.deepEqual(run(0), { won: 100, fooled: { name: 'Ana', points: 100, fooled: 4 } });
  assert.deepEqual(run(3), { won: 25, fooled: { name: 'Ana', points: 25, fooled: 1, right: 3 } });
  assert.deepEqual(run(1, 1), { won: 50, fooled: { name: 'Ana', points: 50, fooled: 2, right: 1 } }, 'whoever said nothing was not fooled');
  assert.deepEqual(run(4), { won: 0, fooled: null });
});
