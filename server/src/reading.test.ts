// A question read aloud: the clock waits for the voice, whatever it lasts, and never for ever.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Question } from '../../shared/questionTypes';
import { DEFAULT_SETTINGS, quizDocSchema } from '../../shared/schemas/quiz';
import { READING_WAIT_MS, createGame, join, onDeadline, setPaused, setReading, start } from './live/engine';
import { hostView, publicView } from './live/views';

const T0 = 1_000_000;
function game(voice?: { take: string; ms: number }) {
  const q = { id: 'q', prompt: 'P', image: null, timeLimitSec: 20, points: 100, speedBonus: false, explanation: '', type: 'true_false', answer: true, voice } as unknown as Question;
  const doc = quizDocSchema.parse({ title: 'T', description: '', language: 'es', settings: { ...DEFAULT_SETTINGS, readSeconds: 3 }, questions: [q] });
  const g = createGame({ pin: '123456', quizId: 1, hostId: 1, doc, now: T0 });
  join(g, { clientId: 'client-a', name: 'Ana', now: T0 });
  start(g, T0);
  return g;
}
const VOICE = { take: 'pregunta_ab.1.mp3', ms: 9000 };

test('without a voice the reading time is the quiz’s', () => {
  const g = game();
  assert.equal(g.introEndsAt, T0 + 3000);
  setReading(g, 0, 20_000, T0); // nothing is being read
  assert.equal(g.introEndsAt, T0 + 3000);
  assert.equal(publicView(g, T0).reading, false);
});

test('with one it lasts what the voice does, even if no screen says anything', () => {
  const g = game(VOICE);
  assert.equal(g.introEndsAt, T0 + 10_500);
  assert.equal(g.deadline, g.introEndsAt);
  assert.equal(publicView(g, T0).reading, true);
});

test('only the host’s screens know the take', () => {
  const g = game(VOICE);
  assert.deepEqual(hostView(g, T0).voice, VOICE);
  assert.ok(!JSON.stringify(publicView(g, T0)).includes('pregunta_'));
});

test('the big screen says how long is left: it opens then, sooner or later than planned', () => {
  const g = game(VOICE);
  setReading(g, 0, 17_000, T0 + 100); // they were still talking
  assert.equal(g.deadline, T0 + 17_100);
  assert.equal(onDeadline(g, T0 + 10_500), false);
  assert.equal(g.phase, 'intro');
  setReading(g, 0, 250, T0 + 12_000);
  onDeadline(g, T0 + 12_250);
  assert.equal(g.phase, 'open');
  assert.equal(g.closesAt! - (T0 + 12_250) >= 20_000, true); // the whole answer time
  setReading(g, 0, 9000, T0 + 13_000); // late: it's open already
  assert.equal(g.phase, 'open');
});

test('it can’t hold the game for ever, nor for another question, nor with rubbish', () => {
  const g = game(VOICE);
  for (let i = 0; i < 100; i++) setReading(g, 0, 60_000, T0 + i * 1000 < T0 + 40_000 ? T0 + i * 1000 : T0 + 40_000);
  assert.equal(g.deadline, T0 + VOICE.ms + READING_WAIT_MS);
  const at = g.deadline;
  for (const bad of [NaN, Infinity]) setReading(g, 0, bad, T0 + 41_000);
  setReading(g, 5, 0, T0 + 41_000);
  assert.equal(g.deadline, at);
});

test('a pause in the middle: the clock stops and the reading can start over', () => {
  const g = game(VOICE);
  setPaused(g, true, T0 + 4000);
  setReading(g, 0, 0, T0 + 5000);
  assert.equal(g.phase, 'intro');
  setPaused(g, false, T0 + 104_000);
  assert.equal(g.introEndsAt, T0 + 110_500);
  setReading(g, 0, 12_000, T0 + 104_000);
  assert.equal(g.deadline, T0 + 116_000);
});
