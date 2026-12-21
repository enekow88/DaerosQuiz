// The lunch game's radio broadcast: which moments the big screen's state brings (client/src/live/broadcast.ts, pure).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HostGameState, HostPlayer } from '../../shared/protocol';
import { detect, LAVA_HIT_MS, newMemory } from '../../client/src/live/broadcast';

const roster = ['Ana', 'Bea', 'Carla', 'Dani'];
const player = (name: string, o: Partial<HostPlayer> = {}): HostPlayer => ({ id: name, name, score: 0, connected: true, answered: false, seat: null, fraction: null, bet: null, ...o });
const state = (o: Partial<HostGameState> = {}): HostGameState =>
  ({
    phase: 'lobby', paused: false, questionIndex: 0, playerCount: 4, answeredCount: 0, closesAt: null, buzz: null, reveal: null,
    leaderboard: null, wager: null, awards: null, awardIndex: 0, duel: null, survival: null, roster, players: [], serverNow: 0, ...o,
  }) as HostGameState;
const evs = (ms: { ev: string; who?: string }[]) => ms.map((m) => (m.who ? `${m.ev}@${m.who}` : m.ev));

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

test('nothing while a question is being read, and a reveal brings at most two moments', () => {
  const mem = newMemory();
  assert.deepEqual(detect(state({ phase: 'open' }), state({ phase: 'intro', questionIndex: 3 }), mem, 0), []);
  const players = roster.map((n, i) => player(n, { fraction: 0, bet: i === 0 ? -300 : null }));
  const reveal = state({
    phase: 'reveal', questionIndex: 3, players,
    reveal: { solution: { kind: 'choice', correct: ['a'] }, summary: { kind: 'choice', counts: { a: 0, b: 4 } }, answered: 4, explanation: '' },
  } as Partial<HostGameState>);
  const ms = detect(state({ phase: 'open', questionIndex: 3 }), reveal, mem, 0);
  assert.ok(ms.length <= 2);
  assert.deepEqual(evs(ms).sort(), ['apuesta_pierde@Ana', 'rebano'], 'the herd went the wrong way; the biggest lost bet');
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
    stage: 'play', number: 2, sudden: false, suddenAfter: 0, saved: false, immune: null, ghosts: [], winner: null,
    players: [
      { playerId: 'Ana', name: 'Ana', person: 'Ana', lives: 0, start: 2, outAt: 2, lost: 1 },
      { playerId: 'Bea', name: 'Bea', person: 'Bea', lives: 2, start: 3, outAt: null, lost: 0 },
    ],
  };
  const g = state({ phase: 'reveal', questionIndex: 9, survival: s } as Partial<HostGameState>);
  const ms = detect(state({ phase: 'open', questionIndex: 9, survival: s } as Partial<HostGameState>), g, newMemory(), 1000);
  const fall = ms.find((m) => m.ev === 'lava_cae');
  assert.equal(fall?.who, 'Ana');
  assert.equal(fall?.at, 1000 + LAVA_HIT_MS);
  assert.ok(!ms.some((m) => m.ev === 'lava_redoble'), 'the screen plays its own drum roll');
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
