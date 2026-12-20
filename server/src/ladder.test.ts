// Ladder wagers ("remontada"): everyone starts with startScore points; on a
// wager question the podium may bet up to 1× the question's points, the middle
// 2×, the last three 3×, never more than half their score but always at least
// the question's points. Nothing / half / the most.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seatPad } from '../../shared/controllers';
import type { Question } from '../../shared/questionTypes';
import { DEFAULT_SETTINGS, quizSettingsSchema, type QuizDoc } from '../../shared/schemas/quiz';
import { LADDER_SHARES, finalStake, ladderCap, wagerZone } from '../../shared/scoring';
import { fromSnapshot, toSnapshot } from './live/checkpoint';
import { awayNames, createGame, join, leaveGame, next, onDeadline, setConnected, start, submitAnswer, submitBet, type LiveGame, type LivePlayer } from './live/engine';
import { hostView, publicView, selfView } from './live/views';

const tf = (i: number, o: Partial<Question> = {}): Question =>
  ({ id: `t${i}`, type: 'true_false', prompt: 'p', image: null, timeLimitSec: 10, points: 100, speedBonus: false, explanation: '', answer: true, ...o }) as Question;
const bet = (i: number) => tf(i, { wager: true, hint: 'Manías' });

function game(questions: Question[]): LiveGame {
  const settings = { ...DEFAULT_SETTINGS, readSeconds: 0, leaderboardEvery: 10, wagerMode: 'ladder' as const, startScore: 1000 };
  const doc: QuizDoc = { title: 'Comida', description: '', language: 'es', settings, questions };
  return createGame({ pin: '123456', quizId: 1, hostId: 1, doc, now: 0, awards: [] });
}

function players(g: LiveGame, n: number): LivePlayer[] {
  return Array.from({ length: n }, (_, i) => {
    const r = join(g, { clientId: `c${i}`, name: `P${i}`, now: 0 });
    assert.ok(r.ok);
    return r.player;
  });
}

test('ladder: zones by place, ties share the better place', () => {
  const ten = [1900, 1800, 1700, 1600, 1500, 1400, 1300, 1200, 1100, 1000];
  assert.deepEqual(
    ten.map((s) => wagerZone(s, ten)),
    ['podium', 'podium', 'podium', 'middle', 'middle', 'middle', 'middle', 'bottom', 'bottom', 'bottom'],
  );
  assert.equal(wagerZone(1000, [1000, 1000, 1000, 1000]), 'podium', 'all tied at the start: all on the podium');
  assert.deepEqual([500, 400, 300, 200, 100].map((s, _, a) => wagerZone(s, a)), ['podium', 'podium', 'podium', 'bottom', 'bottom'], 'five players: no middle');
});

test('ladder: the cap — 1×/2×/3× the points, at most half the score, at least the points', () => {
  assert.equal(ladderCap(1000, 100, 'podium'), 100);
  assert.equal(ladderCap(1000, 100, 'middle'), 200);
  assert.equal(ladderCap(1000, 100, 'bottom'), 300);
  assert.equal(ladderCap(400, 100, 'bottom'), 200, 'never more than half your points');
  assert.equal(ladderCap(150, 100, 'bottom'), 100, 'under 200 points you may still bet 100');
  assert.equal(ladderCap(0, 100, 'bottom'), 100);
});

test('ladder: start score, the offer on the phone, stakes and settling', () => {
  const g = game([tf(0), bet(1), bet(2)]);
  const ps = players(g, 8);
  assert.ok(ps.every((p) => p.score === 1000), 'everyone starts with 1000');
  start(g, 0);
  // Question 1: P0–P3 right (1100), P4–P7 wrong (1000).
  ps.forEach((p, i) => assert.ok(submitAnswer(g, p.id, 0, i < 4, 1000).ok));
  next(g, 5000);
  assert.equal(g.phase, 'wager');
  const w = publicView(g, 5000).wager!;
  assert.deepEqual([w.mode, w.shares], ['ladder', [...LADDER_SHARES]]);
  assert.deepEqual(selfView(g, ps[0]).wagerOffer, { zone: 'podium', cap: 100 });
  assert.deepEqual(selfView(g, ps[7]).wagerOffer, { zone: 'bottom', cap: 300 }, '4 players tied below 4 others: the last three zone');

  assert.deepEqual(submitBet(g, ps[0].id, 1, 25, 6000), { ok: false, error: 'bad_request' }, 'only nothing / half / the most');
  assert.ok(submitBet(g, ps[0].id, 1, 100, 6000).ok);
  assert.ok(submitBet(g, ps[7].id, 1, 100, 6000).ok);
  assert.ok(submitBet(g, ps[6].id, 1, 50, 6000).ok);
  assert.deepEqual(selfView(g, ps[7]).bet, { share: 100, amount: 300 });
  assert.deepEqual(selfView(g, ps[6]).bet, { share: 50, amount: 150 });
  assert.equal(selfView(g, ps[7]).wagerOffer, null, 'once bet, no offer');
  assert.equal(publicView(g, 6000).wager!.allIn, 2);

  // A restart mid-bet keeps the settings and the stakes.
  const back = fromSnapshot(JSON.parse(JSON.stringify(toSnapshot(g))))!;
  assert.ok(back);
  assert.equal(back.doc.settings.wagerMode, 'ladder');
  assert.equal(back.players.get(ps[7].id)!.bets.get(1)!.amount, 300);

  for (const p of ps) if (!p.bets.has(1)) assert.ok(submitBet(g, p.id, 1, 0, 6500).ok);
  assert.equal(g.phase, 'open', 'everyone chose: the question opens');
  // P0 (podium) wrong, P7 (bottom) right, P6 (bottom) wrong.
  ps.forEach((p, i) => assert.ok(submitAnswer(g, p.id, 1, i === 7 || (i > 0 && i < 4), 7000).ok));
  next(g, 20_000);
  assert.equal(ps[0].score, 1100 - 100, 'podium lost its 100');
  assert.equal(ps[7].score, 1000 + 100 + 300, 'last place won 100 + its 300 bet');
  assert.equal(ps[6].score, 1000 - 150);
});

test('ladder: old quizzes and saved games default to % bets and 0 points', () => {
  const s = quizSettingsSchema.parse({ ...DEFAULT_SETTINGS, wagerMode: undefined, startScore: undefined });
  assert.deepEqual([s.wagerMode, s.startScore], ['share', 0]);
  assert.deepEqual(seatPad('wager', null)!.keys, ['0', '25', '50', '100']);
  const pad = seatPad('wager', null, undefined, LADDER_SHARES)!;
  assert.deepEqual(pad.keys, ['0', '50', '100']);
  assert.equal(pad.press([], 3).answer, 100);
  assert.equal(pad.press([], 4).answer, undefined, 'no fourth button');
});

// ------------------------------------------------------------------ subject
const single = (i: number, subject: string, right: string, names: string[]): Question =>
  ({
    id: `s${i}`,
    type: 'single',
    prompt: 'Se pone los calcetines antes que los calzoncillos',
    image: null,
    timeLimitSec: 20,
    points: 100,
    speedBonus: false,
    explanation: '',
    wager: true,
    hint: 'Manías',
    subject,
    options: names.map((n) => ({ id: `o-${n}`, text: n, image: null, correct: n === right })),
  }) as Question;

function rosterGame(questions: Question[], roster: string[]): LiveGame {
  const settings = { ...DEFAULT_SETTINGS, readSeconds: 0, leaderboardEvery: 10, wagerMode: 'ladder' as const, startScore: 1000, roster, subjectBonus: 100 };
  return createGame({ pin: '123456', quizId: 1, hostId: 1, doc: { title: 'Comida', description: '', language: 'es', settings, questions }, now: 0, awards: [] });
}

test('subject: players join by picking a name from the guest list, each name once', () => {
  const g = rosterGame([tf(0)], ['Ana', 'Borja', 'Carla']);
  assert.deepEqual(join(g, { clientId: 'c1', name: 'Pepe', now: 0 }), { ok: false, error: 'not_on_list' });
  const r = join(g, { clientId: 'c1', name: 'ana', now: 0 });
  assert.ok(r.ok);
  assert.deepEqual([r.player.name, r.player.person], ['Ana', 'Ana']);
  assert.deepEqual(join(g, { clientId: 'c2', name: 'Ana', now: 0 }), { ok: false, error: 'name_taken' });
  assert.ok(join(g, { clientId: 'c1', name: 'Ana', now: 0 }).ok, 'the same phone can come back');
});

test('subject: secret before the reveal, nothing counts for them, they win 100 per player fooled', () => {
  const names = ['Ana', 'Borja', 'Carla', 'Dani', 'Eva'];
  const opts = ['Ana', 'Borja', 'Carla', 'Dani'];
  const g = rosterGame([single(0, 'Ana', 'Ana', opts), single(1, 'Borja', 'Borja', opts)], names);
  const ps = names.map((n, i) => {
    const r = join(g, { clientId: `c${i}`, name: n, now: 0 });
    assert.ok(r.ok);
    return r.player;
  });
  const [ana, borja, carla, dani, eva] = ps;
  start(g, 0);
  // Nothing anywhere says who it is about (the right option is the only link, and it's redacted too).
  const look = () => JSON.stringify([publicView(g, 1), ...ps.map((p) => selfView(g, p)), hostView(g, 1)]);
  assert.ok(!look().includes('"subject"'), 'no subject field before the reveal');
  assert.deepEqual(selfView(g, ana).wagerOffer, selfView(g, borja).wagerOffer, 'the subject is offered the same bet as anyone');
  for (const p of ps) assert.ok(submitBet(g, p.id, 0, 100, 1000).ok);
  assert.ok(!look().includes('"subject"'));

  // Q1 about Ana: she answers herself (a bluff), nobody else gets it.
  const pick = (n: string) => `o-${n}`;
  const answers: [LivePlayer, string][] = [[ana, 'Ana'], [borja, 'Carla'], [carla, 'Dani'], [dani, 'Borja']]; // Eva doesn't answer
  for (const [p, n] of answers) assert.ok(submitAnswer(g, p.id, 0, pick(n), 2000).ok, p.name);
  while (g.phase !== 'reveal') assert.ok(next(g, 60_000).ok || onDeadline(g, 60_000));
  assert.equal(ana.score, 1000 + 3 * 100, 'Ana: her bet is void; +100 for each of the 3 who answered wrong');
  assert.deepEqual(ana.lastResult?.subject, { bonus: 300 });
  assert.equal(ana.answers.has(0), false, 'her bluff leaves no trace in stats');
  assert.equal(ana.correctCount, 0);
  assert.deepEqual(g.reveal?.fooled, { name: 'Ana', points: 300, fooled: 3 });
  assert.equal(borja.score, 1000 - 100, 'Borja lost his bet');
  assert.equal(eva.score, 1000 - 100, 'no answer: bet lost');

  // Q2 about Borja: Carla gets it, so Borja wins nothing (and loses nothing).
  next(g, 70_000); // leaderboard or next
  if ((g.phase as string) !== 'wager') next(g, 71_000);
  assert.equal(g.phase as string, 'wager');
  for (const p of ps) assert.ok(submitBet(g, p.id, 1, 0, 72_000).ok);
  const before = borja.score;
  assert.ok(submitAnswer(g, borja.id, 1, pick('Ana'), 73_000).ok);
  assert.ok(submitAnswer(g, carla.id, 1, pick('Borja'), 73_000).ok);
  assert.ok(submitAnswer(g, dani.id, 1, pick('Ana'), 73_000).ok);
  while (g.phase !== 'reveal') assert.ok(next(g, 90_000).ok || onDeadline(g, 90_000));
  assert.equal(borja.score, before);
  assert.deepEqual(borja.lastResult?.subject, { bonus: 0 });
  assert.equal(g.reveal?.fooled, null);
  assert.equal(carla.correctCount, 1);
});

// ------------------------------------------------------- most likely to…
test('likely: majority voters score, the most voted loses 100, ties share the shame', () => {
  const names = ['Ana', 'Borja', 'Carla', 'Dani'];
  const likely = (i: number): Question =>
    ({
      id: `l${i}`,
      type: 'likely',
      prompt: '…acabar llorando en una boda ajena',
      image: null,
      timeLimitSec: 20,
      points: 100,
      speedBonus: false,
      explanation: '',
      shame: 100,
      options: names.map((n) => ({ id: `p-${n}`, text: n, image: null, correct: false })),
    }) as Question;
  const g = rosterGame([likely(0), likely(1)], names);
  const ps = names.map((n, i) => {
    const r = join(g, { clientId: `c${i}`, name: n, now: 0 });
    assert.ok(r.ok);
    return r.player;
  });
  const [ana, borja, carla, dani] = ps;
  start(g, 0);
  // Q1: 3 votes for Borja (Borja votes for himself), Dani votes Ana.
  for (const [p, n] of [[ana, 'Borja'], [borja, 'Borja'], [carla, 'Borja'], [dani, 'Ana']] as const) assert.ok(submitAnswer(g, p.id, 0, `p-${n}`, 1000).ok);
  assert.equal(g.phase, 'reveal');
  assert.deepEqual([ana.score, borja.score, carla.score, dani.score], [1100, 1000, 1100, 1000], 'majority +100; Borja +100 −100');
  assert.deepEqual(g.reveal?.shamed, { names: ['Borja'], votes: 3, points: 100 });
  assert.equal(borja.lastResult?.shamed, 100);
  // Q2: a tie, 2 and 2: both lose 100, and everyone voted with "a" majority.
  next(g, 30_000);
  if ((g.phase as string) !== 'open') next(g, 31_000);
  for (const [p, n] of [[ana, 'Carla'], [borja, 'Carla'], [carla, 'Dani'], [dani, 'Dani']] as const) assert.ok(submitAnswer(g, p.id, 1, `p-${n}`, 32_000).ok);
  assert.deepEqual(g.reveal?.shamed?.names, ['Carla', 'Dani']);
  assert.deepEqual([ana.score, borja.score, carla.score, dani.score], [1200, 1100, 1100, 1000]);
});

// ---------------------------------------------------------- final phase
test('final phase: from finalFrom on, bets are 0 / 25 / 50 % of the score', () => {
  const g = game([tf(0), bet(1), bet(2)]);
  g.doc.settings.finalFrom = 3;
  const [a] = players(g, 4);
  // Move on (host's Next / timers) until the game reaches `phase` on question `i`.
  let now = 0;
  const reach = (phase: string, i: number) => {
    for (let k = 0; k < 20 && !(g.phase === phase && g.questionIndex === i); k++) {
      now += 30_000;
      if (!next(g, now).ok) onDeadline(g, now);
    }
    assert.deepEqual([g.phase, g.questionIndex], [phase, i]);
  };
  start(g, 0);
  assert.ok(submitAnswer(g, a.id, 0, true, 1000).ok);
  reach('wager', 1);
  assert.equal(publicView(g, now).wager!.mode, 'ladder', 'question 2: still the first phase');
  reach('wager', 2);
  const w = publicView(g, 42_000).wager!;
  assert.deepEqual([w.mode, w.shares], ['final', [0, 25, 50]]);
  assert.deepEqual(submitBet(g, a.id, 2, 100, 42_000), { ok: false, error: 'bad_request' }, 'never all in');
  assert.ok(submitBet(g, a.id, 2, 50, 42_000).ok);
  assert.deepEqual(selfView(g, a).bet, { share: 50, amount: Math.min(Math.round(a.score / 2), 500) });
  assert.equal(finalStake(100_000, 100, 50), 500, 'never more than 5× the points (no compounding)');
  assert.equal(selfView(g, a).wagerOffer, null);
});

// ------------------------------------------------------- number podium
test('ranked number: the 3 closest score 100/60/30, bets won on the podium, the subject caught within the margin', () => {
  const names = ['Ana', 'Borja', 'Carla', 'Dani', 'Eva'];
  const num = (i: number, subject: string): Question =>
    ({ id: `n${i}`, type: 'number', prompt: '¿Cuántas plantas?', image: null, timeLimitSec: 30, points: 100, speedBonus: false, explanation: '', wager: true, hint: 'Manías', subject, answer: 34, tolerance: 3, maxDistance: 10, decimals: 0, unit: '', slider: null, ranked: true }) as Question;
  const g = rosterGame([num(0, 'Eva'), num(1, 'Eva')], names);
  const ps = names.map((n, i) => {
    const r = join(g, { clientId: `c${i}`, name: n, now: 0 });
    assert.ok(r.ok);
    return r.player;
  });
  const [ana, borja, carla, dani, eva] = ps;
  start(g, 0);
  for (const p of ps) assert.ok(submitBet(g, p.id, 0, 100, 500).ok);
  // Distances: Ana 6, Borja 6 (tie, 1st), Carla 10 (3rd: two ahead), Dani 30 (4th). Nobody within ±3: Eva fools them.
  for (const [p, v] of [[ana, 40], [borja, 28], [carla, 44], [dani, 4], [eva, 34]] as const) assert.ok(submitAnswer(g, p.id, 0, v, 1000).ok);
  assert.equal(g.phase, 'reveal');
  assert.deepEqual([ana.score, borja.score, carla.score, dani.score], [1000 + 100 + 100, 1000 + 100 + 100, 1000 + 30 + 100, 1000 - 100]);
  assert.deepEqual(g.reveal?.fooled, { name: 'Eva', points: 400, fooled: 4 });
  assert.equal(eva.score, 1400);
});

test('roster: a dead phone\'s player can be taken over from another phone; Leave mid-game keeps the player', () => {
  const g = rosterGame([tf(0), tf(1)], ['Ana', 'Borja']);
  const ana = join(g, { clientId: 'phone-1', name: 'Ana', now: 0 });
  assert.ok(ana.ok);
  assert.ok(join(g, { clientId: 'phone-2', name: 'Borja', now: 0 }).ok);
  start(g, 0);
  assert.ok(submitAnswer(g, ana.player.id, 0, true, 1000).ok);
  const score = ana.player.score;
  assert.deepEqual(join(g, { clientId: 'phone-3', name: 'Ana', now: 2000 }), { ok: false, error: 'name_taken' }, 'not while she is here');
  setConnected(g, ana.player.id, false, 3000); // battery dies
  assert.deepEqual(awayNames(g), ['Ana']);
  const back = join(g, { clientId: 'phone-3', name: 'Ana', now: 4000 });
  assert.ok(back.ok);
  assert.equal(back.player.id, ana.player.id, 'the same player');
  assert.equal(back.player.score, score);
  assert.equal(back.player.clientId, 'phone-3');
  // Leave mid-game: away, not gone.
  leaveGame(g, ana.player.id, 5000);
  assert.ok(g.players.has(ana.player.id));
  assert.deepEqual(awayNames(g), ['Ana']);
});

// ---------------------------------------------------------- score floor
test('score floor: a lost bet or the room’s shame never takes anyone below it', () => {
  const names = ['Ana', 'Borja', 'Carla', 'Dani'];
  const likely: Question = {
    id: 'l0',
    type: 'likely',
    prompt: '…dormirse en el cine',
    image: null,
    timeLimitSec: 20,
    points: 100,
    speedBonus: false,
    explanation: '',
    shame: 100,
    options: names.map((n) => ({ id: `p-${n}`, text: n, image: null, correct: false })),
  } as Question;
  const g = rosterGame([bet(0), likely], names);
  g.doc.settings.startScore = 150;
  g.doc.settings.scoreFloor = 100;
  const ps = names.map((n, i) => {
    const r = join(g, { clientId: `c${i}`, name: n, now: 0 });
    assert.ok(r.ok);
    return r.player;
  });
  const [ana, borja, carla, dani] = ps;
  start(g, 0);
  // Everyone bets the lot (100: "house money", more than half of 150); only Borja is right.
  for (const p of ps) assert.ok(submitBet(g, p.id, 0, 100, 500).ok);
  while (g.phase !== 'open') assert.ok(next(g, 1000).ok || onDeadline(g, 1000));
  for (const p of ps) assert.ok(submitAnswer(g, p.id, 0, p === borja, 2000).ok);
  assert.equal(g.phase, 'reveal');
  assert.deepEqual([ana.score, borja.score, carla.score, dani.score], [100, 350, 100, 100], 'lost 50, not 100: the floor');
  assert.deepEqual(ana.lastResult?.wager, { amount: 100, delta: -50 });
  // Ana, at the floor, is the room's pick: she loses nothing, and her phone knows she was picked.
  next(g, 30_000);
  if ((g.phase as string) !== 'open') next(g, 31_000);
  for (const p of ps) assert.ok(submitAnswer(g, p.id, 1, p === ana ? 'p-Borja' : 'p-Ana', 32_000).ok);
  assert.deepEqual(g.reveal?.shamed?.names, ['Ana']);
  assert.equal(ana.score, 100);
  assert.equal(ana.lastResult?.shamed, 0);
  // Without a floor (old quizzes) the default is 0, as before.
  const { scoreFloor: _, ...old } = DEFAULT_SETTINGS;
  assert.equal(quizSettingsSchema.parse(old).scoreFloor, 0);
});
