// The lunch game's radio broadcast: which moments the big screen's state brings (client/src/live/broadcast.ts, pure).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HostGameState, HostPlayer } from '../../shared/protocol';
import { FRESH_MS, READING, READ_LEAD_MS, showsBumper, nextUp, PIT, TAKE, detect, jabOf, LAVA_HIT_MS, newMemory, suddenDelay, nextChapter, PERSONAL_LINES, STORIES, TALK_MARGIN_MS, trackFor } from '../../client/src/live/broadcast';

const roster = ['Ana', 'Bea', 'Carla', 'Dani'];
const player = (name: string, o: Partial<HostPlayer> = {}): HostPlayer => ({ id: name, name, score: 0, connected: true, answered: false, seat: null, fraction: null, bet: null, ...o });
const state = (o: Partial<HostGameState> = {}): HostGameState =>
  ({
    phase: 'lobby', paused: false, questionIndex: 0, playerCount: 4, answeredCount: 0, closesAt: null, buzz: null, reveal: null,
    leaderboard: null, wager: null, awards: null, awardIndex: 0, duel: null, survival: null, roster, players: [], serverNow: 0, ...o,
  }) as HostGameState;
const evs = (ms: { ev: string; who?: string }[]) => ms.map((m) => (m.who ? `${m.ev}@${m.who}` : m.ev));

test('with an opening film nothing is said in the lobby until it has played; then the greeting, however many are in', () => {
  const mem = newMemory();
  mem.quiet = true;
  const two = state({ players: [player('Ana'), player('Bea')] });
  detect(null, two, mem, 0);
  const all = state({ players: roster.map((n) => player(n)) });
  assert.deepEqual(evs(detect(two, all, mem, 0)), [], 'no greeting, no arrivals, no "all in"');
  mem.quiet = false;
  mem.opened = true;
  assert.ok(evs(detect(all, all, mem, 0)).includes('saludo'));
  // Started by hand with few in: still greeted.
  const few = newMemory();
  few.opened = true;
  assert.ok(evs(detect(null, state({ players: [player('Ana')] }), few, 0)).includes('saludo'));
});

test('the greeting waits for most of the guest list (the QR code), once; arrivals are named', () => {
  const mem = newMemory();
  const two = state({ players: [player('Ana'), player('Bea')] });
  assert.deepEqual(evs(detect(null, two, mem, 0)), []);
  const three = state({ players: [player('Ana'), player('Bea'), player('Carla')] });
  assert.deepEqual(evs(detect(two, three, mem, 0)), ['saludo', 'llega@Carla']);
  assert.equal(detect(three, three, mem, 0).length, 0, 'never twice');
  const full = detect(null, state({ players: [player('Ana')] }), newMemory(), 0);
  assert.ok(full.find((m) => m.ev === 'llega') === undefined && full.length === 0);
});

test('while a question is being read only its word underneath, and a reveal brings one moment: the news', () => {
  const mem = newMemory();
  const reading = detect(state({ phase: 'open' }), state({ phase: 'intro', questionIndex: 3, questionCount: 20 } as Partial<HostGameState>), mem, 0);
  assert.ok(reading.length === 1 && reading[0].bg && reading[0].ev.startsWith('sig'));
  const players = roster.map((n, i) => player(n, { fraction: 0, bet: i === 0 ? -300 : null }));
  const reveal = state({
    phase: 'reveal', questionIndex: 3, players,
    reveal: { solution: { kind: 'choice', correct: ['a'] }, summary: { kind: 'choice', counts: { a: 0, b: 4 } }, answered: 4, explanation: '' },
  } as Partial<HostGameState>);
  const ms = detect(state({ phase: 'open', questionIndex: 3 }), reveal, mem, 0);
  assert.equal(ms.length, 1);
  assert.ok(['apuesta_pierde@Ana', 'rebano'].includes(evs(ms)[0]), 'the herd went the wrong way, or the biggest lost bet');
  // The same again: the other one, not the same words twice in a row.
  const again = detect(state({ phase: 'open', questionIndex: 4 }), { ...reveal, questionIndex: 4 } as HostGameState, mem, 0);
  assert.notDeepEqual(evs(again), evs(ms));
  assert.ok(ms.every((m) => m.valid(reveal) && !m.valid({ ...reveal, phase: 'leaderboard' } as HostGameState)), 'only while its screen is on');
});

test('a spot-on number names who got it', () => {
  const players = roster.map((n) => player(n, { fraction: n === 'Bea' ? 1 : 0.2 }));
  const g = state({
    phase: 'reveal', questionIndex: 2, players,
    reveal: { solution: { kind: 'number', value: 42, tolerance: 0, unit: '', decimals: 0 }, summary: { kind: 'number', buckets: [], below: 0, above: 0, closest: [{ name: 'Bea', value: 42 }], exact: 1, median: 30 }, answered: 4, explanation: '' },
  } as Partial<HostGameState>);
  assert.ok(evs(detect(state({ phase: 'open', questionIndex: 2 }), g, newMemory(), 0)).includes('numero_clavado@Bea'));
});

test('the lava: whoever falls is named after the drum roll', () => {
  const s = {
    stage: 'play', number: 2, sudden: false, suddenAfter: 0, suddenNext: false, reviveRun: 3, reviveUntil: 10, saved: false, immune: null, ghosts: [], winner: null,
    players: [
      { playerId: 'Ana', name: 'Ana', person: 'Ana', lives: 0, start: 2, outAt: 2, lost: 1, run: 0, back: false },
      { playerId: 'Bea', name: 'Bea', person: 'Bea', lives: 2, start: 3, outAt: null, lost: 0, run: null, back: false },
    ],
  };
  const g = state({ phase: 'reveal', questionIndex: 9, survival: s } as Partial<HostGameState>);
  const ms = detect(state({ phase: 'open', questionIndex: 9, survival: s } as Partial<HostGameState>), g, newMemory(), 1000);
  const fall = ms.find((m) => m.ev === 'lava_cae');
  assert.equal(fall?.who, 'Ana');
  assert.equal(fall?.at, 1000 + LAVA_HIT_MS);
  assert.ok(!ms.some((m) => m.ev === 'lava_redoble'), 'the screen plays its own drum roll');

  // With a jab for the question: after the fall's news, once the pit has settled.
  const take = 'pregunta_0123456789ab.1.mp3';
  const mem = newMemory();
  mem.jabs = new Set(['zasca_0123456789ab']);
  const intro = state({ phase: 'intro', questionIndex: 9, survival: s, voice: { take, ms: 5000 } } as Partial<HostGameState>);
  detect(null, intro, mem, 0);
  const withJab = detect(intro, g, mem, 1000);
  const jab = withJab.find((m) => m.ev === 'zasca_0123456789ab');
  assert.ok(jab && jab.at! > fall!.at! && jab.prio < fall!.prio, 'the jab comes after who fell');
});

test('a pause and its end are full screen; names off the guest list are never said', () => {
  const mem = newMemory();
  const g = state({ phase: 'leaderboard', questionIndex: 4 });
  const paused = detect(g, { ...g, paused: true }, mem, 0);
  assert.deepEqual(evs(paused), ['pausa']);
  assert.ok(paused[0].full);
  const back = detect({ ...g, paused: true }, g, mem, 0);
  assert.equal(back[0].ev, 'sigue');
  const stranger = state({ players: [player('Zoe')], roster });
  assert.deepEqual(evs(detect(state(), stranger, mem, 0)).filter((e) => e.startsWith('llega')), []);
});

const question = (type: string) => ({ type, prompt: '' }) as unknown as HostGameState['question'];

test('each question comes up with a word (its number and kind only), underneath, while it is read', () => {
  const mem = newMemory();
  const at = (qi: number, type = 'single') => detect(state({ phase: 'leaderboard', questionIndex: qi - 1, questionCount: 10 } as Partial<HostGameState>), state({ phase: 'intro', questionIndex: qi, questionCount: 10, question: question(type) } as Partial<HostGameState>), mem, 0);
  const first = at(0);
  assert.deepEqual(evs(first), ['sig_primera']);
  assert.ok(first[0].bg && first[0].valid(state({ phase: 'intro', questionIndex: 0 })) && !first[0].valid(state({ phase: 'open', questionIndex: 0 })));
  assert.deepEqual(evs(at(9)), ['sig_ultima']);
  // The first number and the first vote bring how they score, once; without that take, the usual word.
  const tip = at(2, 'number')[0];
  assert.equal(tip.ev, 'tip_number');
  assert.equal(tip.alt?.at(-1), 'sig');
  assert.equal(at(3, 'likely')[0].ev, 'tip_likely');
  assert.ok(['sig', 'sig_vamos', 'sig_likely'].includes(at(4, 'likely')[0].ev));
  assert.ok(['sig', 'sig_vamos', 'sig_number'].includes(at(5, 'number')[0].ev));
  assert.deepEqual(at(2), [], 'once per question');
  assert.deepEqual(evs(at(7)), ['sig_recta'], 'the last stretch, once');
  assert.notEqual(at(8)[0].ev, 'sig_recta');
});

test('a new question: its word lands with the bumper, the reading waits for it to go (not after a bet: its bumper came then)', () => {
  const take = 'pregunta_0123456789ab.1.mp3';
  const intro = (o: object = {}) => state({ phase: 'intro', questionIndex: 3, questionCount: 10, question: question('single'), voice: { take, ms: 5000 }, ...o } as Partial<HostGameState>);
  const from = state({ phase: 'reveal', questionIndex: 2, questionCount: 10 } as Partial<HostGameState>);
  const read = detect(from, intro(), newMemory(), 50_000).find((m) => m.ev === READING)!;
  assert.equal(read.at, 50_000 + READ_LEAD_MS);
  for (const m of detect(from, intro(), newMemory(), 50_000).filter((x) => x.ev.startsWith('sig'))) assert.ok(m.at! > 50_000 && m.at! < 50_000 + READ_LEAD_MS);
  const bet = state({ phase: 'wager', questionIndex: 3, questionCount: 10 } as Partial<HostGameState>);
  const after = detect(bet, intro({ wager: { mode: 'share' } }), newMemory(), 50_000).find((m) => m.ev === READING)!;
  assert.equal(after.at, undefined);
  assert.ok(showsBumper(from, intro()) && !showsBumper(bet, intro({ wager: {} })) && showsBumper(from, bet) && !showsBumper(null, intro()));
});

test('they talk underneath every other question, after a moment to read and over before its last seconds', () => {
  const mem = newMemory();
  const players = roster.map((n, i) => player(n, { score: i * 100 }));
  const open = (qi: number) => state({ phase: 'open', questionIndex: qi, closesAt: 30_000, players, playerCount: 4 } as Partial<HostGameState>);
  const talk = (qi: number) => detect(open(qi), open(qi), mem, 10_000).filter((m) => m.bg);
  assert.deepEqual(talk(0), []);
  const t = talk(1);
  assert.equal(t.length, 1);
  assert.equal(t[0].ev, 'hilo', 'a story first');
  assert.equal(t[0].at, 13_000);
  assert.equal(t[0].fitBy, 30_000 - TALK_MARGIN_MS);
  assert.deepEqual(talk(1), [], 'once');
  assert.deepEqual(talk(2), []);
  assert.equal(talk(3).length, 1);
  assert.ok(!t[0].valid({ ...open(1), answeredCount: 4 }), 'not when (almost) everyone has answered');
  const duel = state({ phase: 'open', questionIndex: 5, closesAt: 30_000, players, duel: { stage: 'play' } } as Partial<HostGameState>);
  assert.deepEqual(detect(duel, duel, mem, 0).filter((m) => m.bg), [], 'not in a duel');
});

test('stories go in order, chapter by chapter; a guest has at most their own lines', () => {
  const mem = newMemory();
  const have = (story: string, n: number) => n <= 2;
  assert.deepEqual(nextChapter(mem, have), [STORIES[0], 1]);
  mem.chapters[STORIES[0]] = 2;
  assert.deepEqual(nextChapter(mem, have), [STORIES[1], 1]);
  for (const s of STORIES) mem.chapters[s] = 2;
  assert.equal(nextChapter(mem, have), null);
  // Quiet standings: half the time a guest's own line; never more than PERSONAL_LINES for one guest.
  const lb = [{ rank: 1, name: 'Ana', score: 100, playerId: 'Ana', gained: 0, streak: 0, prevRank: 1 }];
  const m2 = newMemory();
  let said = 0;
  for (let i = 0; i < 60; i++) {
    const g = state({ phase: 'leaderboard', questionIndex: i, leaderboard: lb } as Partial<HostGameState>);
    said += detect(state({ phase: 'reveal', questionIndex: i, leaderboard: lb } as Partial<HostGameState>), g, m2, 0).filter((m) => m.ev === 'personal').length;
  }
  assert.equal(said, PERSONAL_LINES);
});

test('the music follows the moment, and is silent at reveals and standings', () => {
  const at = (phase: string, survival: unknown = null) => trackFor({ phase, survival } as unknown as HostGameState);
  assert.deepEqual(['lobby', 'wager', 'intro', 'open', 'duel', 'podium', 'awards'].map((p) => at(p)), ['sala', 'apuesta', 'pensar', 'pensar', 'duelo', 'podio', 'podio']);
  for (const p of ['reveal', 'leaderboard', 'ended']) assert.equal(at(p), null, p);
  // The whole last-one-standing round, its reveals too, then the winner.
  for (const p of ['survival', 'open', 'reveal']) assert.equal(at(p, { stage: 'play' }), 'lava', p);
  assert.equal(at('survival', { stage: 'result' }), 'podio');
});

test("takes' names: numbered moments count too", () => {
  assert.deepEqual(['descanso_1.1.mp3', 'remontada.1@ana.mp3', 'llega.2.mp3'].map((f) => TAKE.exec(f)?.slice(1)), [['descanso_1', undefined], ['remontada', 'ana'], ['llega', undefined]]);
});

test('the intruder: after some duels of each phase and before the last round, once each', () => {
  const at = (phase: number, closed: number, nextDuel: number | null = 5) => state({ phase: 'map', journey: { phase, closed, nextDuel, duels: [[5, 10, 15, 20, 25], [5, 10, 15]] } } as unknown as Partial<HostGameState>);
  const mem = newMemory();
  const from = state({ phase: 'leaderboard' });
  const said = (g: HostGameState) => detect(from, g, mem, 0).map((m) => m.ev).filter((e) => e.startsWith('intruso'));
  assert.deepEqual(
    [at(1, 0), at(1, 5), at(1, 10), at(1, 15), at(1, 20), at(1, 25, null), at(2, 0), at(2, 5), at(2, 10), at(2, 15, null), at(3, 16, null)].map(said),
    [[], ['intruso_1'], [], ['intruso_4'], [], ['intruso_5'], [], ['intruso_2'], [], ['intruso_6'], []],
  );
  // Only one map in the second phase: the last visit waits for the last-one-standing round.
  mem.done.clear();
  assert.deepEqual([at(2, 6, null), at(3, 16, null), at(3, 16, null)].map(said), [['intruso_2'], ['intruso_6'], []]);
});

test('a break: they gossip, about the intruder too only if he has already been in', () => {
  const at = (number: number, kind: string) => state({ phase: 'rest', rest: { number, kind, endsAt: 60_000 } } as unknown as Partial<HostGameState>);
  const said = (g: HostGameState, seen: string[]) => {
    const mem = newMemory();
    for (const x of seen) mem.done.add(x);
    return detect(state({ phase: 'leaderboard' }), g, mem, 0).filter((m) => m.ev.startsWith('descanso')).map((m) => [m.ev, ...(m.alt ?? [])]);
  };
  assert.deepEqual(said(at(1, 'break'), ['intruso_1']), [['descanso_1s', 'descanso_1']]);
  assert.deepEqual(said(at(1, 'break'), ['intruso_1', 'intruso_4']), [['descanso_1']]);
  assert.deepEqual(said(at(2, 'break'), ['intruso_5']), [['descanso_2']]);
  assert.deepEqual(said(at(3, 'final'), ['intruso_5']), [['descanso_3s', 'descanso_3']]);
  assert.deepEqual(said(at(3, 'final'), ['intruso_6']), [['descanso_3']]);
});

test('a question read aloud: its reading comes with it, after a word at most, and again if a pause cut it off', () => {
  const voice = { take: 'pregunta_ab12.1.mp3', ms: 5000 };
  const intro = (o: Partial<HostGameState> = {}) => state({ phase: 'intro', questionIndex: 3, questionCount: 20, voice, ...o } as Partial<HostGameState>);
  const mem = newMemory();
  const ms = detect(state({ phase: 'open' }), intro(), mem, 0).sort((a, b) => b.prio - a.prio);
  const reading = ms.at(-1)!;
  assert.equal(reading.take, voice.take);
  assert.ok(ms.length <= 2 && ms.every((m) => m === reading || m.ev.startsWith('sig')));
  assert.equal(detect(intro(), intro(), mem, 0).length, 0, 'once');
  assert.ok(!reading.valid(state({ phase: 'open', questionIndex: 3 })) && !reading.valid(intro({ paused: true })));
  const again = detect(intro({ paused: true }), intro(), mem, 0);
  assert.deepEqual(again.map((m) => m.take), [voice.take], 'read again, and nothing else over it');
  assert.ok(TAKE.test(voice.take));
});

test('coming back from a pause never covers a question', () => {
  for (const phase of ['wager', 'open'] as const) assert.ok(detect(state({ phase, paused: true }), state({ phase }), newMemory(), 0).filter((m) => m.ev === 'sigue').every((m) => m.bg && !m.full));
});

test('the subject who fooled the room: all of it, half of it, or too few to talk about', () => {
  const said = (fooled: object) => {
    const players = roster.map((n) => player(n, { fraction: n === 'Ana' ? null : 0 }));
    const g = state({ phase: 'reveal', questionIndex: 3, players, reveal: { solution: { kind: 'choice', correct: ['a'] }, summary: { kind: 'choice', counts: { a: 1, b: 1, c: 1 } }, answered: 3, explanation: '', fooled } } as Partial<HostGameState>);
    return evs(detect(state({ phase: 'open', questionIndex: 3 }), g, newMemory(), 0)).filter((e) => e.startsWith('engana'));
  };
  assert.deepEqual(said({ name: 'Ana', points: 75, fooled: 3 }), ['engana@Ana']);
  assert.deepEqual(said({ name: 'Ana', points: 50, fooled: 2, right: 1 }), ['engana_muchos@Ana']);
  assert.deepEqual(said({ name: 'Ana', points: 25, fooled: 1, right: 2 }), []);
});

test('the lava: whoever comes back is named after the falls, once they are up', () => {
  const p = (name: string, o: object) => ({ playerId: name, name, person: name, lives: 1, start: 2, outAt: null, lost: 0, run: null, back: false, ...o });
  const s = {
    stage: 'play', number: 5, sudden: false, suddenAfter: 0, suddenNext: false, reviveRun: 3, reviveUntil: 10, saved: false, immune: null, winner: null, ghosts: [{ playerId: 'Ana', name: 'Ana', person: 'Ana' }],
    players: [p('Ana', { back: true }), p('Bea', { lives: 0, outAt: 5, lost: 1, run: 0 }), p('Carla', {}), p('Dani', {})],
  };
  const g = state({ phase: 'reveal', questionIndex: 9, survival: s } as Partial<HostGameState>);
  const ms = detect(state({ phase: 'open', questionIndex: 9, survival: s } as Partial<HostGameState>), g, newMemory(), 1000);
  const back = ms.find((m) => m.ev === 'resucita')!;
  assert.equal(back.who, 'Ana');
  const fall = ms.find((m) => m.ev === 'lava_uy')!;
  assert.ok(back.at! > fall.at! && fall.fitBy! < back.at! + FRESH_MS, 'the falls first, a shout that is over while coming back is still news');
  // Told in that order, though coming back matters more.
  const first = nextUp(ms, g, fall.at!);
  assert.equal(first.m, fall);
  assert.equal(nextUp(first.rest, g, fall.at! + 2000).m, back);
  assert.ok(!ms.some((m) => m.ev === 'fantasma'));
});

test('the lava: sudden death is announced once, after everything else, and before its first question if it was missed', () => {
  const p = (name: string, o: object) => ({ playerId: name, name, person: name, lives: 1, start: 2, outAt: null, lost: 0, run: null, back: false, ...o });
  const s = {
    stage: 'play', number: 10, sudden: false, suddenAfter: 10, suddenNext: true, reviveRun: 3, reviveUntil: 10, saved: false, immune: null, winner: null, ghosts: [],
    players: [p('Ana', { back: true }), p('Bea', { lives: 0, outAt: 10, lost: 1 }), p('Carla', {}), p('Dani', {})],
  };
  const at = (phase: string, x: object, questionIndex = 9) => state({ phase, questionIndex, survival: { ...s, ...x } } as unknown as Partial<HostGameState>);
  const mem = newMemory();
  const ms = detect(at('open', { suddenNext: false }), at('reveal', {}), mem, 1000);
  const it = ms.find((m) => m.ev === 'muerte_subita')!;
  assert.ok(it, 'announced');
  assert.ok(ms.every((m) => m === it || (m.at ?? 0) < it.at!), 'the last thing said');
  assert.ok(ms.length <= 3);
  const eleventh = { number: 11, sudden: true, suddenNext: false };
  assert.ok(!detect(at('reveal', {}), at('intro', eleventh, 10), mem, 20_000).some((m) => m.ev === 'muerte_subita'), 'once');
  const late = detect(at('reveal', {}), at('intro', eleventh, 10), newMemory(), 20_000).find((m) => m.ev === 'muerte_subita');
  assert.ok(late && late.prio > 100, 'missed: before the question is read');
});

test('the lava: several falling are told together, as they go; never one by one', () => {
  const p = (name: string, lives: number, lost: number) => ({ playerId: name, name, person: name, lives, start: 1, outAt: lives ? null : 4, lost, run: null, back: false });
  const at = (players: object[]) => {
    const g = state({ phase: 'reveal', questionIndex: 9, survival: { stage: 'play', number: 4, sudden: false, suddenAfter: 0, suddenNext: false, reviveRun: 0, reviveUntil: 0, saved: false, immune: null, ghosts: [], winner: null, players } } as unknown as Partial<HostGameState>);
    return detect(state({ phase: 'open', questionIndex: 9 }), g, newMemory(), 0);
  };
  const four = [p('E', 1, 0), p('F', 1, 0), p('G', 1, 0)];
  const two = at([p('Ana', 0, 1), p('Bea', 0, 1), ...four]);
  assert.deepEqual(evs(two), ['lava_caen']);
  assert.equal(two[0].at, LAVA_HIT_MS + PIT.each);
  assert.deepEqual(evs(at([p('Ana', 0, 1), p('Bea', 0, 1), p('Carla', 0, 1), ...four])), ['lava_caen_varios']);
  // The second in line falls later than the first: not named before it's seen.
  const second = at([p('Ana', 1, 1), p('Bea', 0, 1), ...four]);
  assert.deepEqual([evs(second), second[0].at], [['lava_cae@Bea'], LAVA_HIT_MS + PIT.each]);
});

test('old news is not told; what carries the game is, however late', () => {
  const players = roster.map((n) => player(n, { fraction: 1 }));
  const g = state({ phase: 'reveal', questionIndex: 3, players, reveal: { solution: { kind: 'choice', correct: ['a'] }, summary: { kind: 'choice', counts: { a: 4 } }, answered: 4, explanation: '' } } as Partial<HostGameState>);
  const ms = detect(state({ phase: 'open', questionIndex: 3 }), g, newMemory(), 1000);
  assert.deepEqual(evs(ms), ['todos_aciertan']);
  assert.equal(nextUp(ms, g, 1000 + FRESH_MS).m, ms[0]);
  const late = nextUp(ms, g, 1001 + FRESH_MS);
  assert.ok(late.m === null && late.gone.length === 1);
  const lb = roster.map((name, i) => ({ rank: i + 1, name, score: 0, playerId: name, gained: 0, streak: 0, prevRank: null }));
  const podium = state({ phase: 'podium', leaderboard: lb } as unknown as Partial<HostGameState>);
  let queue = detect(state({ phase: 'reveal' }), podium, newMemory(), 0);
  const said: string[] = [];
  for (let now = 0; queue.length; now += 12_000) {
    const next = nextUp(queue, podium, now);
    said.push(...evs([next.m!]));
    queue = next.rest;
  }
  assert.deepEqual(said, ['podio_tercero@Carla', 'podio_segundo@Bea', 'campeon@Ana'], 'from the third up, all of them');
});

test("a question's jab at its reveal: its own, or the voted guest's on a 'most likely'; else the usual talk", () => {
  const players = roster.map((n) => player(n, { answered: true, fraction: n === 'Ana' ? 1 : 0 }));
  const take = 'pregunta_0123456789ab.1.mp3';
  assert.equal(jabOf(take), 'zasca_0123456789ab');
  assert.ok(TAKE.test('zasca_0123456789ab.1@ana.mp3'));
  const intro = state({ phase: 'intro', questionIndex: 2, players, voice: { take, ms: 5000 } } as Partial<HostGameState>);
  const choice = { solution: { kind: 'choice', correct: ['a'] }, summary: { kind: 'choice', counts: { a: 1, b: 3 } }, answered: 4, explanation: '' };
  const reveal = (r: object) => state({ phase: 'reveal', questionIndex: 2, players, reveal: { ...choice, ...r } } as Partial<HostGameState>);

  let mem = newMemory();
  mem.jabs = new Set(['zasca_0123456789ab']);
  detect(null, intro, mem, 0);
  assert.deepEqual(evs(detect(intro, reveal({}), mem, 0)), ['zasca_0123456789ab']);

  // A vote: the jab about whoever is alone at the top; no take about them, the usual talk.
  // A tie: its own jab (no names) if there are takes for it, else nobody is named (it would be one of them only).
  for (const [names, tie, want] of [[['Bea'], false, ['zasca_0123456789ab@Bea']], [['Bea', 'Carla'], true, ['voto_empate']], [['Bea', 'Carla'], false, []], [['Dani'], false, ['verguenza@Dani']]] as const) {
    mem = newMemory();
    mem.jabs = new Set(['zasca_0123456789ab@bea', ...(tie ? ['voto_empate'] : [])]);
    detect(null, intro, mem, 0);
    assert.deepEqual(evs(detect(intro, reveal({ shamed: { names, votes: 3, points: 100 } }), mem, 0)), want);
  }

  // Another question's reading, or no reading at all: no jab.
  mem = newMemory();
  mem.jabs = new Set(['zasca_0123456789ab']);
  detect(null, intro, mem, 0);
  const later = state({ phase: 'reveal', questionIndex: 3, players, reveal: choice } as Partial<HostGameState>);
  assert.ok(!evs(detect(intro, later, mem, 0)).some((e) => e.startsWith('zasca_')));
});
