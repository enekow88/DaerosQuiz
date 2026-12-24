// The live-game state machine. Pure apart from id generation: every function
// takes `now` and mutates the game, so it's unit-testable with a fake clock.
// GameManager owns the timers and sockets; this file owns the rules.
//
// lobby → ([wager] → intro → open → reveal → [leaderboard])×N → podium → [awards] → ended
// Duels (settings.duelEvery) come between questions: duel (pick → vs) → (intro → open → reveal)×≤5 → duel (result) → leaderboard
// The final elimination round (settings.survivalLives) comes after the last question, before the podium:
//   survival (intro: lives) → (intro → open → reveal)×n → survival (result) → podium
import { createHash, randomBytes } from 'crypto';
import { AWARDS, defaultStyle, type AwardStyle, type GameAward } from '../../../shared/awards';
import {
  DUEL_MAX_QUESTIONS,
  DUEL_PICK_MS,
  DUEL_VS_MS,
  DUEL_WINS,
  NAME_MAX,
  WAGER_MS,
  type DuelSide,
  type DuelStage,
  cleanName,
  type GamePhase,
  type LiveErrorCode,
  type QuestionResult,
  type SurvivalStage,
  REST_MS,
  type RestKind,
  type DealRow,
  type RevealInfo,
  type WagerMode,
} from '../../../shared/protocol';
import { isNameAllowed } from '../../../shared/names';
import { CATCH_START_MS, TICK_MS } from '../../../shared/catchGame';
import { seatClientId } from '../../../shared/controllers';
import {
  acceptAnswer,
  buttonsPlayable,
  closeAnswers,
  shameOf,
  betWon,
  catchesSubject,
  cutoffOf,
  grade,
  isUntimed,
  isWager,
  penaltyOf,
  solutionOf,
  summarizeAnswers,
  turnsOf,
  type Answer,
  type Question,
} from '../../../shared/questionTypes';
import type { QuizDoc } from '../../../shared/schemas/quiz';
import { PLAYER_CAP } from '../../../shared/schemas/settings';
import { FINAL_SHARES, LADDER_SHARES, WAGER_SHARES, finalStake, ladderCap, ladderStake, scoreAnswer, wagerStake, wagerZone, type WagerZone } from '../../../shared/scoring';
import { pickAwards } from './awards';

/** Late answers within this window after the deadline still count (network jitter). */
export const ANSWER_GRACE_MS = 300;
/** Half the player's median RTT is subtracted from their time, capped here. */
export const MAX_LATENCY_COMP_MS = 250;
/** How long reveal/leaderboard stay up in auto-advance mode. */
export const AUTO_ADVANCE_MS = 6000;
/** Comeback bonus: this share of a question's points for players below the median score. */
export const COMEBACK_SHARE = 0.25;
/** Default and hard cap; each game takes its own `maxPlayers` from the admin settings. */
export const MAX_PLAYERS = PLAYER_CAP;

export interface LiveAnswer {
  /** As the question type accepted it (opaque here). */
  answer: Answer;
  fraction: number;
  responseMs: number;
  /** Filled in at reveal. */
  points: number;
}

/** A bet on a wager question. */
export interface LiveBet {
  /** % of the score (one of WAGER_SHARES). */
  share: number;
  /** Points staked, fixed when the bet is placed. */
  amount: number;
  /** Filled in at reveal: +amount if won, minus what was lost otherwise. */
  delta: number | null;
}

/** A turn on a buzzer question (Buzz in): who has it, and the main clock it stopped. */
export interface LiveBuzz {
  playerId: string;
  /** When they buzzed (server clock). */
  at: number;
  /** Their response time: since the question opened, as for any answer. */
  ms: number;
  /** When the turn runs out; null when the host judges it. */
  endsAt: number | null;
  /** Time that was left on the question (ms), for when the clock resumes. */
  left: number;
}

/** A duel: its pick, its two duellists' score, the others' bets, its result. */
export interface LiveDuel {
  number: number;
  stage: DuelStage;
  /** The leader when it began: they pick who duels. */
  picker: string | null;
  /** Already set (the last one who hadn't duelled): only the rival is picked. */
  fixed: string | null;
  a: string | null;
  b: string | null;
  /** Points: [a, b]. */
  wins: [number, number];
  played: number;
  /** The last duel question's point. */
  point: DuelSide | null;
  winner: DuelSide | null;
  steal: number;
  /** Who each of the others backed, by player id. */
  bets: Record<string, DuelSide>;
  endsAt: number | null;
}

/** The final elimination round: lives by player id (those in it), and who fell when. */
export interface LiveSurvival {
  stage: SurvivalStage;
  /** Lives at the start, from each player's place then. Only these players are in it. */
  start: Record<string, number>;
  lives: Record<string, number>;
  /** The round's question each player fell at (1 = its first). */
  outAt: Record<string, number>;
  /** Its questions closed so far. */
  played: number;
  /** The last question's outcome: who lost lives (and how many), nobody lost (all wrong), whose question it was, ghosts who got it right. */
  lost: Record<string, number>;
  saved: boolean;
  immune: string | null;
  ghosts: string[];
  winner: string | null;
  /** Right answers given while out, by player id (the King of the ghosts award). */
  ghostRight: Record<string, number>;
  /** Coming back: right answers in a row as a ghost, who has used it up, and who came back on the last question. */
  run: Record<string, number>;
  revived: string[];
  back: string[];
}

/** The lives dealt at the end of each phase, and the first phase's points (set aside until the second ends). */
export interface LiveDeals {
  number: 1 | 2;
  /** Lives by player id, both deals added up. */
  lives: Record<string, number>;
  /** The last ones of the first phase: they may win the comeback life. */
  last: string[];
  /** Points at the end of the first phase; empty again once added back. */
  banked: Record<string, number>;
  /** The deal on screen. */
  rows: Omit<DealRow, 'name' | 'person'>[];
}

export interface LivePlayer {
  id: string;
  clientId: string;
  name: string;
  score: number;
  streak: number;
  correctCount: number;
  /** Total response time of fully-correct answers: the leaderboard tie-break. */
  correctMs: number;
  connected: boolean;
  socketId: string | null;
  /** Recent round-trip times (ms) from server pings. */
  rtts: number[];
  joinedAt: number;
  answers: Map<number, LiveAnswer>;
  /** Bets on wager questions, by question index. */
  bets: Map<number, LiveBet>;
  lastResult: QuestionResult | null;
  /** Below the median score when the current question started (comeback bonus). */
  comeback: boolean;
  /** Rank after each question closed, by question index (null = not in the game yet). */
  ranks: (number | null)[];
  /** Questions that closed while connected but unanswered. */
  idle: number;
  /** A physical controller's seat (1–6), answered for by the presenter page; null for phones. */
  seat: number | null;
  /** The roster name this player picked when joining (null: no roster). Questions about them match on it. */
  person: string | null;
}

export interface LiveGame {
  pin: string;
  quizId: number;
  hostId: number;
  title: string;
  /** Snapshot taken when the game opened; editing the quiz doesn't affect it. */
  doc: QuizDoc;
  /** Secret: each question's mini-game seed is derived from it (`questionSeed`). */
  seed: string;
  phase: GamePhase;
  paused: boolean;
  pausedAt: number | null;
  /** Paused because the server restarted mid-question (cleared on resume). */
  restored: boolean;
  /** Time left on the deadline when paused. */
  remainingMs: number | null;
  locked: boolean;
  /** Player cap for this game (admin setting when it opened). */
  maxPlayers: number;
  /** Host switch for emoji reactions. */
  reactionsOn: boolean;
  /** The enabled awards as configured when the game opened. */
  awardStyles: AwardStyle[];
  /** Picked at the podium, presented one by one in the awards phase. */
  awards: GameAward[];
  /** The award on screen (awards phase); -1 before. */
  awardIndex: number;
  /** -1 in the lobby. */
  questionIndex: number;
  /** When betting closes (wager phase). */
  wagerEndsAt: number | null;
  introEndsAt: number | null;
  /** When this question's intro began (a reading can't hold it for ever). */
  introFrom: number | null;
  openedAt: number | null;
  closesAt: number | null;
  /** When GameManager should call onDeadline (null = waiting for the host). */
  deadline: number | null;
  reveal: RevealInfo | null;
  /** Buzz in: the turn being played (the question's clock is stopped: `closesAt` is null). */
  buzz: LiveBuzz | null;
  /** Ranks just before the last question was scored (leaderboard movement). */
  prevRanks: Map<string, number>;
  /** The duel on now (null between duels). */
  duel: LiveDuel | null;
  /** Duel questions not played yet (taken out of `doc.questions` at start; each goes back in when played). */
  duelPool: Question[];
  /** Players who have duelled (so everyone gets one before anybody gets a second). */
  duelled: string[];
  duelCount: number;
  /** Normal questions closed since the last duel. */
  sinceDuel: number;
  /** The final elimination round (kept after it ends: its order is the final ranking). */
  survival: LiveSurvival | null;
  /** Its questions not played yet (taken out of `doc.questions` at start, like duel questions). */
  survivalPool: Question[];
  /** Two deals of lives (settings.phaseLives): what has been dealt so far (null before the first). */
  deals: LiveDeals | null;
  /** A duel just ended: the map comes after the standings. */
  mapDue: boolean;
  /** The host cut this phase short (`endPhase`). */
  cut: 1 | 2 | null;
  /** The map has been seen partway through the second phase. */
  midMap: boolean;
  /** The radio's intruder: nobody goes on until the big screen says he's gone (or `until`, if it never does). */
  interrupt: { on: boolean; until: number } | null;
  /** The opening film is on the big screen until then (lobby only; null: not playing). */
  filmUntil: number | null;
  /** Breaks taken so far (settings.restAt). */
  rests: number;
  /** The latest one's kind. */
  restKind: RestKind | null;
  /** When the break on now may end. */
  restEndsAt: number | null;
  players: Map<string, LivePlayer>;
  /** clientIds of kicked players. */
  banned: Set<string>;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  lastActivity: number;
  persisted: boolean;
}

export type Result<T extends object = object> = ({ ok: true } & T) | { ok: false; error: LiveErrorCode };
const err = (error: LiveErrorCode) => ({ ok: false as const, error });

/** Every award that is on by default, with its default name and emoji. */
export const defaultAwardStyles = (): AwardStyle[] => AWARDS.map(defaultStyle).filter((s) => s.enabled);

export function createGame(o: {
  pin: string;
  quizId: number;
  hostId: number;
  doc: QuizDoc;
  now: number;
  maxPlayers?: number;
  awards?: AwardStyle[];
}): LiveGame {
  return {
    pin: o.pin,
    quizId: o.quizId,
    hostId: o.hostId,
    title: o.doc.title,
    doc: o.doc,
    seed: randomBytes(16).toString('hex'),
    phase: 'lobby',
    paused: false,
    pausedAt: null,
    restored: false,
    remainingMs: null,
    locked: false,
    maxPlayers: Math.min(o.maxPlayers ?? MAX_PLAYERS, MAX_PLAYERS),
    reactionsOn: true,
    awardStyles: (o.awards ?? defaultAwardStyles()).filter((s) => s.enabled),
    awards: [],
    awardIndex: -1,
    questionIndex: -1,
    wagerEndsAt: null,
    introEndsAt: null,
    introFrom: null,
    openedAt: null,
    closesAt: null,
    deadline: null,
    reveal: null,
    buzz: null,
    prevRanks: new Map(),
    duel: null,
    duelPool: [],
    duelled: [],
    duelCount: 0,
    sinceDuel: 0,
    survival: null,
    survivalPool: [],
    deals: null,
    mapDue: false,
    cut: null,
    midMap: false,
    interrupt: null,
    filmUntil: null,
    rests: 0,
    restKind: null,
    restEndsAt: null,
    players: new Map(),
    banned: new Set(),
    createdAt: o.now,
    startedAt: null,
    endedAt: null,
    lastActivity: o.now,
    persisted: false,
  };
}

/**
 * The current question's seed for mini games: the same for every player, new
 * for every question and game, and not guessable from earlier ones.
 */
export const questionSeed = (g: LiveGame) => createHash('sha256').update(`${g.seed}:${g.questionIndex}`).digest('hex').slice(0, 16);
/** Mini games: answers may be at most this many ticks ahead of the server's clock (a phone's clock is a bit off). */
const TICK_SLACK = 50;

export const currentQuestion = (g: LiveGame): Question | undefined => g.doc.questions[g.questionIndex];
export const isOver = (g: LiveGame) => g.phase === 'podium' || g.phase === 'awards' || g.phase === 'ended' || (g.phase === 'rest' && g.restKind === 'thanks');

/** Reactions only between questions: never while one is on screen (no distraction, no load during the answer storm). */
const REACTION_PHASES = new Set<GamePhase>(['lobby', 'reveal', 'leaderboard', 'podium', 'awards', 'survival', 'deal', 'map', 'rest']);
export const reactionsAllowed = (g: LiveGame) => g.reactionsOn && REACTION_PHASES.has(g.phase);

// ------------------------------------------------------------------ players

/** "Ana", "Ana 2", "Ana 3"… (case-insensitive), always within NAME_MAX. */
export function uniqueName(g: LiveGame, wanted: string): string {
  const taken = new Set([...g.players.values()].map((p) => p.name.toLowerCase()));
  const base = cleanName(wanted) || 'Player';
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`;
    const name = base.slice(0, NAME_MAX - suffix.length) + suffix;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

export function findByClientId(g: LiveGame, clientId: string): LivePlayer | undefined {
  for (const p of g.players.values()) if (p.clientId === clientId) return p;
  return undefined;
}

/** Join (or re-join with the same clientId, keeping score and name). */
export function join(
  g: LiveGame,
  o: { clientId: string; name: string; now: number },
): Result<{ player: LivePlayer; rejoined: boolean }> {
  if (g.banned.has(o.clientId)) return err('kicked');
  const existing = findByClientId(g, o.clientId);
  if (existing?.seat) return err('bad_request'); // a seat is the presenter's, not a phone's
  if (existing) {
    existing.connected = true;
    return { ok: true, player: existing, rejoined: true };
  }
  if (isOver(g)) return err('game_locked');
  if (g.locked) return err('game_locked');
  if (g.players.size >= g.maxPlayers) return err('game_full');
  const roster = rosterOf(g);
  let person: string | null = null;
  if (roster.length) {
    // A guest list: pick your own name from it, once (the host can kick a wrong pick).
    person = roster.find((n) => n.toLowerCase() === cleanName(o.name).toLowerCase()) ?? null;
    if (!person) return err('not_on_list');
    const holder = [...g.players.values()].find((p) => p.person === person);
    if (holder) {
      if (holder.connected) return err('name_taken');
      // Their phone died or left: this phone takes the player over, score and all.
      holder.clientId = o.clientId;
      holder.connected = true;
      g.lastActivity = o.now;
      return { ok: true, player: holder, rejoined: true };
    }
  } else if (!isNameAllowed(o.name)) return err('name_not_allowed');
  const player = newPlayer(g, o.clientId, person ?? o.name, o.now, null, person);
  g.players.set(player.id, player);
  g.lastActivity = o.now;
  return { ok: true, player, rejoined: false };
}

function newPlayer(g: LiveGame, clientId: string, name: string, now: number, seat: number | null = null, person: string | null = null): LivePlayer {
  return {
    id: randomBytes(8).toString('hex'),
    clientId,
    name: uniqueName(g, name),
    score: startScore(g),
    streak: 0,
    correctCount: 0,
    correctMs: 0,
    connected: true,
    socketId: null,
    rtts: [],
    joinedAt: now,
    answers: new Map(),
    bets: new Map(),
    lastResult: null,
    comeback: false,
    ranks: [],
    idle: 0,
    seat,
    person,
  };
}

/** The quiz's guest list (empty: players type any name). */
export const rosterOf = (g: LiveGame): string[] => g.doc.settings.roster ?? [];

/** Roster names picked by a player who is here (connected). */
export const takenNames = (g: LiveGame): string[] => [...g.players.values()].flatMap((p) => (p.person && p.connected ? [p.person] : []));

/** Roster names whose player is away (phone off or left): another phone can take them over. */
export const awayNames = (g: LiveGame): string[] => [...g.players.values()].flatMap((p) => (p.person && !p.connected ? [p.person] : []));

/**
 * A player taps "Leave". In the lobby (or without a guest list) they're gone;
 * once a roster game has started they only go away, so they (or another phone
 * of theirs) can pick their name again and carry on with their score.
 */
export function leaveGame(g: LiveGame, playerId: string, now: number): void {
  if (rosterOf(g).length && g.phase !== 'lobby') setConnected(g, playerId, false, now);
  else removePlayer(g, playerId, now, false);
}

/** The player a question is about, if they're in the game. */
export function subjectOf(g: LiveGame, q: Question): LivePlayer | undefined {
  if (!q.subject) return undefined;
  const want = q.subject.toLowerCase();
  return [...g.players.values()].find((p) => p.person?.toLowerCase() === want);
}

/** The player playing on a controller seat. */
export function seatPlayer(g: LiveGame, seat: number): LivePlayer | undefined {
  return findByClientId(g, seatClientId(seat));
}

/**
 * A controller seat joins (its big button, on the presenter page) or comes back
 * online. The host is trusted: no name blocklist, but the lobby lock and the
 * player cap still apply to new seats.
 */
export function joinSeat(g: LiveGame, o: { seat: number; name: string; now: number }): Result<{ player: LivePlayer; rejoined: boolean }> {
  const existing = seatPlayer(g, o.seat);
  if (existing) {
    existing.connected = true;
    return { ok: true, player: existing, rejoined: true };
  }
  if (isOver(g) || g.locked) return err('game_locked');
  if (g.players.size >= g.maxPlayers) return err('game_full');
  const player = newPlayer(g, seatClientId(o.seat), o.name, o.now, o.seat);
  g.players.set(player.id, player);
  g.lastActivity = o.now;
  return { ok: true, player, rejoined: false };
}

/** Questions a controller seat can't answer (too many options, or a type without buttons). */
export const buttonlessQuestions = (g: LiveGame) => g.doc.questions.flatMap((q, i) => (buttonsPlayable(q) ? [] : [i]));
const hasSeats = (g: LiveGame) => [...g.players.values()].some((p) => p.seat !== null);

/** Lobby only: leave questions out of this game (the quiz itself is untouched). At least one must remain. */
export function skipQuestions(g: LiveGame, indexes: number[], now: number): Result {
  if (g.phase !== 'lobby') return err('wrong_phase');
  const drop = new Set(indexes);
  if (![...drop].every((i) => Number.isInteger(i) && i >= 0 && i < g.doc.questions.length)) return err('bad_request');
  const questions = g.doc.questions.filter((_, i) => !drop.has(i));
  if (!questions.length) return err('bad_request');
  g.doc = { ...g.doc, questions };
  g.lastActivity = now;
  return { ok: true };
}

/** Host renames a player (no blocklist: the host decides). Keeps names unique. */
export function renamePlayer(g: LiveGame, playerId: string, wanted: string, now: number): Result {
  const p = g.players.get(playerId);
  if (!p) return err('not_in_game');
  if (!cleanName(wanted)) return err('bad_request');
  const old = p.name;
  p.name = ''; // so the player's own current name doesn't count as taken
  p.name = uniqueName(g, wanted);
  if (p.name !== old) g.lastActivity = now;
  return { ok: true };
}

/** Remove a player; kicked players can't come back with the same device. */
export function removePlayer(g: LiveGame, playerId: string, now: number, ban: boolean): void {
  const p = g.players.get(playerId);
  if (!p) return;
  dropTurn(g, playerId, now);
  g.players.delete(playerId);
  if (ban) g.banned.add(p.clientId);
  maybeCloseEarly(g, now);
}

export function setConnected(g: LiveGame, playerId: string, connected: boolean, now: number): void {
  const p = g.players.get(playerId);
  if (!p) return;
  p.connected = connected;
  if (!connected) {
    p.socketId = null;
    dropTurn(g, playerId, now);
    maybeCloseEarly(g, now);
  }
}

// ---------------------------------------------------------------- lifecycle

export function start(g: LiveGame, now: number): Result {
  if (g.phase !== 'lobby') return err('wrong_phase');
  if (g.players.size === 0) return err('no_players');
  // Seats can only press buttons: the host skips what they can't answer first.
  if (hasSeats(g) && buttonlessQuestions(g).length) return err('seats_incompatible');
  // Duel and last-one-standing questions wait apart: each comes in when a duel or the final round needs it.
  const pool = g.doc.questions.filter((q) => q.duel);
  const final = g.doc.questions.filter((q) => q.survival && !q.duel);
  if (pool.length || final.length) {
    const rest = g.doc.questions.filter((q) => !q.duel && !q.survival);
    if (!rest.length) return err('quiz_not_ready');
    g.duelPool = (g.doc.settings.duelEvery ?? 0) > 0 ? pool : [];
    g.survivalPool = g.doc.settings.survivalLives?.length ? final : [];
    g.doc = { ...g.doc, questions: rest };
  }
  g.startedAt = now;
  if (g.doc.settings.lockLobbyOnStart) g.locked = true;
  if (twoDeals(g)) showMap(g, now);
  else enterQuestion(g, 0, now);
  return { ok: true };
}

function enterQuestion(g: LiveGame, index: number, now: number): void {
  g.questionIndex = index;
  g.reveal = null;
  g.buzz = null;
  markComeback(g);
  g.openedAt = null;
  g.closesAt = null;
  if (isWager(currentQuestion(g)!)) {
    g.phase = 'wager';
    g.wagerEndsAt = now + WAGER_MS;
    g.deadline = g.wagerEndsAt;
    return;
  }
  enterIntro(g, now);
}

/** What a voice has beyond its own length when nobody says how it's going. */
const VOICE_SPARE_MS = 1500;
/** Longest an intro can wait for the voice (what they were saying, a transition) on top of the reading itself. */
export const READING_WAIT_MS = 35_000;
/** The current question's reading time: its voice's, if it's read aloud, else the quiz's. */
export function introMs(g: LiveGame): number {
  const q = currentQuestion(g);
  const own = g.doc.settings.readSeconds * 1000;
  return q?.voice ? Math.max(own, q.voice.ms + VOICE_SPARE_MS) : own;
}

/**
 * The big screen's radio leads: the question opens when it's been read, `leftMs` from now. If the screen never says
 * anything (no radio, no sound), the intro lasts what the reading would have; and it can't hold the game for good.
 */
export function setReading(g: LiveGame, questionIndex: number, leftMs: number, now: number): void {
  const q = currentQuestion(g);
  if (g.phase !== 'intro' || g.paused || questionIndex !== g.questionIndex || !q?.voice || !Number.isFinite(leftMs)) return;
  const latest = (g.introFrom ?? now) + q.voice.ms + READING_WAIT_MS;
  g.introEndsAt = g.deadline = Math.max(now, Math.min(now + Math.max(0, leftMs), latest));
}

/** Show the question (reading time first, if any). */
function enterIntro(g: LiveGame, now: number): void {
  g.wagerEndsAt = null;
  const readMs = introMs(g);
  if (readMs > 0) {
    g.phase = 'intro';
    g.introFrom = now;
    g.introEndsAt = now + readMs;
    g.deadline = g.introEndsAt;
  } else {
    openQuestion(g, now);
  }
}

/**
 * Freeze who gets the comeback bonus for this question: players strictly below
 * the median score. Not on the first question, when everyone is tied at 0.
 */
function markComeback(g: LiveGame): void {
  const players = [...g.players.values()];
  const on = g.doc.settings.comebackBonus && g.questionIndex > 0;
  const s = players.map((p) => p.score).sort((a, b) => a - b);
  const mid = s.length / 2;
  const median = s.length % 2 ? s[Math.floor(mid)] : (s[mid - 1] + s[mid]) / 2;
  for (const p of players) p.comeback = on && p.score < median;
}

function openQuestion(g: LiveGame, now: number): void {
  const q = currentQuestion(g)!;
  g.phase = 'open';
  g.introEndsAt = null;
  g.openedAt = now;
  g.closesAt = now + q.timeLimitSec * 1000;
  g.buzz = null;
  // Cash out: the question ends at its (secret) crash; the countdown still shows the time limit.
  const cutoff = cutoffOf(q, questionSeed(g));
  g.deadline = (cutoff === null ? g.closesAt : Math.min(g.closesAt, now + cutoff)) + ANSWER_GRACE_MS;
}

/** Score everyone for the current question and show the answer. */
function closeQuestion(g: LiveGame, now: number): void {
  if (g.duel?.stage === 'play') return closeDuelQuestion(g, now);
  if (g.survival?.stage === 'play') return closeSurvivalQuestion(g, now);
  g.sinceDuel++;
  const q = currentQuestion(g)!;
  const i = g.questionIndex;
  const s = g.doc.settings;
  const seed = questionSeed(g);
  const turns = turnsOf(q) !== null;
  const penalty = penaltyOf(q);
  // What a player can still lose: never below the quiz's floor (and never below 0).
  const floor = s.scoreFloor ?? 0;
  const losable = (p: LivePlayer) => Math.max(0, p.score - floor);
  let answered = 0;
  g.buzz = null;
  // Before the first question everyone is tied, so there's no movement to show.
  g.prevRanks = i === 0 ? new Map() : new Map(rankings(g).map((p, r) => [p.id, r + 1]));

  // A question about a player: they played along, but nothing counts for them (settled below).
  const subject = subjectOf(g, q);
  // Types that score from everyone's answers (Odd one out, a ranked number) or write a secret in
  // (Cash out). The subject's bluff takes no place among them.
  const withAnswers = [...g.players.values()].filter((p) => p.answers.has(i) && p !== subject);
  const closed = closeAnswers(
    q,
    withAnswers.map((p) => p.answers.get(i)!.answer),
    seed,
  );
  if (closed)
    withAnswers.forEach((p, k) => {
      const a = p.answers.get(i)!;
      a.answer = closed[k].answer;
      a.fraction = closed[k].fraction;
    });

  for (const p of g.players.values()) {
    const a = p.answers.get(i);
    if (a) answered++;
    if (p === subject) continue;
    const fraction = a?.fraction ?? 0;
    // Warm-up (0-point) questions don't touch streaks; nor does not buzzing in (only one player can be right).
    if (q.points > 0 && (a || !turns)) p.streak = fraction === 1 ? p.streak + 1 : 0;
    let points = a
      ? scoreAnswer({ points: q.points, timeLimitSec: q.timeLimitSec, speedBonus: q.speedBonus && !isUntimed(q.type), speedWeight: s.speedWeight, fraction, responseMs: a.responseMs })
      : 0;
    // A wrong answer can cost points (Buzz in), never below the floor. (Not -lost: no -0.)
    if (a && fraction === 0 && penalty > 0) points = 0 - Math.min(losable(p), Math.round(q.points * penalty));
    // Streak bonus: +10% of the question's points per consecutive correct answer after the first, max +50%.
    if (points > 0 && s.streakBonus && p.streak > 1) points += Math.round(q.points * Math.min(0.5, 0.1 * (p.streak - 1)));
    const comebackBonus = points > 0 && p.comeback ? Math.round(q.points * COMEBACK_SHARE * fraction) : 0;
    points += comebackBonus;
    if (a) a.points = points;
    p.score += points;
    // A bet is won with a fully right answer (a ranked number: on its podium); otherwise it's lost (never below the floor).
    const bet = isWager(q) ? p.bets.get(i) : undefined;
    if (bet) {
      const lost = Math.min(bet.amount, losable(p));
      bet.delta = betWon(q, fraction) ? bet.amount : 0 - lost; // not -lost: no -0 when nothing was lost
      p.score += bet.delta;
    }
    if (a && fraction === 1) {
      p.correctCount++;
      p.correctMs += a.responseMs;
    }
    if (!a && p.connected && !turns) p.idle++;
    const wager = bet && bet.amount > 0 ? { amount: bet.amount, delta: bet.delta! } : null;
    p.lastResult = { questionIndex: i, answered: !!a, fraction, points, streak: p.streak, comebackBonus, wager };
  }
  // The subject wins so much per player who answered wrong; without `subjectAlways`, only if nobody got it fully right.
  let fooled: RevealInfo['fooled'] = null;
  if (subject) {
    const others = [...g.players.values()].filter((p) => p !== subject);
    const right = others.filter((p) => {
      const a = p.answers.get(i);
      return !!a && catchesSubject(q, a.answer, a.fraction);
    }).length;
    const wrong = others.filter((p) => p.answers.has(i)).length - right;
    const cap = s.subjectBonusCap ?? 0;
    const raw = (right && !s.subjectAlways) || q.points <= 0 ? 0 : wrong * (s.subjectBonus ?? 0);
    const bonus = cap > 0 ? Math.min(cap, raw) : raw;
    const a = subject.answers.get(i);
    // Their answer was only a bluff: it leaves no trace in the tally, the awards or the report.
    subject.answers.delete(i);
    const bet = subject.bets.get(i);
    if (bet) bet.delta = 0; // void: neither won nor lost
    subject.score += bonus;
    if (!a && subject.connected) subject.idle++;
    subject.lastResult = { questionIndex: i, answered: !!a, fraction: a?.fraction ?? 0, points: bonus, streak: subject.streak, comebackBonus: 0, wager: null, subject: { bonus } };
    if (bonus > 0) fooled = { name: subject.name, points: bonus, fooled: wrong, ...(right ? { right } : {}) };
  }
  // Most likely to…: whoever the room named most loses points (never below the floor).
  const named = shameOf(q, [...g.players.values()].flatMap((p) => (p.answers.has(i) ? [p.answers.get(i)!.answer] : [])));
  let shamed: RevealInfo['shamed'] = null;
  if (named) {
    const who = new Set(named.names.map((n) => n.toLowerCase()));
    for (const p of g.players.values()) {
      if (!p.person || !who.has(p.person.toLowerCase())) continue;
      const lost = Math.min(named.points, losable(p));
      p.score -= lost;
      if (p.lastResult?.questionIndex === i) p.lastResult = { ...p.lastResult, shamed: lost };
    }
    shamed = named;
  }
  // Rank history, for the awards (comeback kid, rollercoaster…).
  rankings(g).forEach((p, r) => {
    while (p.ranks.length < i) p.ranks.push(null);
    p.ranks[i] = r + 1;
  });

  g.reveal = { solution: solutionOf(q), summary: summarizeAnswers(q, answerEntries(g), { seed }), answered, explanation: q.explanation, fooled, shamed };
  g.phase = 'reveal';
  g.deadline = s.autoAdvance ? now + AUTO_ADVANCE_MS : null;
}

function afterReveal(g: LiveGame, now: number): void {
  if (g.duel?.stage === 'play') return afterDuelQuestion(g, now);
  if (g.survival?.stage === 'play') return afterSurvivalQuestion(g, now);
  const i = g.questionIndex;
  // The last one: the podium, or first the standings the final round's lives come from.
  if (i >= g.doc.questions.length - 1) {
    if (!survivalReady(g)) return toPodium(g, now);
    g.phase = 'leaderboard';
    g.deadline = g.doc.settings.autoAdvance ? now + AUTO_ADVANCE_MS : null;
    return;
  }
  // Never between a phase's last question and its lives.
  if (!firstDealDue(g) && duelDue(g) && startDuel(g, now)) return;
  if ((i + 1) % g.doc.settings.leaderboardEvery === 0 || firstDealDue(g)) {
    g.phase = 'leaderboard';
    g.deadline = g.doc.settings.autoAdvance ? now + AUTO_ADVANCE_MS : null;
  } else {
    nextQuestion(g, now);
  }
}

function toPodium(g: LiveGame, now: number): void {
  addBank(g);
  g.phase = 'podium';
  g.deadline = null;
  g.endedAt = now;
  g.awards = pickAwards(g, rankings(g));
  g.awardIndex = -1;
}

/** Podium → each award in turn → ended (straight to ended when nobody won one). */
function nextAward(g: LiveGame, now: number): void {
  if (g.awardIndex >= g.awards.length - 1) return g.doc.settings.restThanks ? startRest(g, 'thanks', now) : end(g, now);
  g.phase = 'awards';
  g.awardIndex++;
  g.deadline = g.doc.settings.autoAdvance ? now + AUTO_ADVANCE_MS : null;
}

/** End now (host pressed End). Scores so far stand; an open question isn't scored. */
export function end(g: LiveGame, now: number): void {
  addBank(g);
  g.interrupt = null;
  g.phase = 'ended';
  g.deadline = null;
  g.paused = false;
  g.restored = false;
  g.endedAt ??= now;
}

/** The host's universal "Next" button. */
export function next(g: LiveGame, now: number): Result {
  if (g.paused) return err('paused');
  if (g.interrupt && now < g.interrupt.until) return err('wrong_phase');
  g.interrupt = null;
  g.lastActivity = now;
  switch (g.phase) {
    case 'lobby':
      return start(g, now);
    case 'wager':
      enterIntro(g, now);
      break;
    case 'intro':
      openQuestion(g, now);
      break;
    case 'open':
      closeQuestion(g, now);
      break;
    case 'reveal':
      afterReveal(g, now);
      break;
    case 'leaderboard':
      if (secondDealDue(g)) dealLives(g, 2, now);
      else if (g.questionIndex >= g.doc.questions.length - 1) {
        if (!startSurvival(g, now)) toPodium(g, now);
      } else nextQuestion(g, now);
      break;
    case 'deal':
      if (g.deals?.number === 2 && g.doc.settings.restFinal) startRest(g, 'final', now);
      else if (restDue(g)) startRest(g, 'break', now);
      else showMap(g, now);
      break;
    case 'rest':
      if (g.restEndsAt !== null && now < g.restEndsAt) return err('wrong_phase');
      g.restEndsAt = null;
      if (g.restKind === 'thanks') end(g, now);
      else showMap(g, now);
      break;
    case 'map':
      if (g.questionIndex < g.doc.questions.length - 1) enterQuestion(g, g.questionIndex + 1, now);
      else if (!startSurvival(g, now)) toPodium(g, now);
      break;
    case 'duel':
      duelNext(g, now);
      break;
    case 'survival':
      if (g.survival?.stage === 'intro') startSurvivalQuestion(g, now);
      else toPodium(g, now);
      break;
    case 'podium':
    case 'awards':
      nextAward(g, now);
      break;
    case 'ended':
      return err('wrong_phase');
  }
  return { ok: true };
}

/** Timer fired. Ignored if stale (paused, or the deadline moved). */
export function onDeadline(g: LiveGame, now: number): boolean {
  if (g.paused || g.deadline === null || now < g.deadline) return false;
  // A turn ran out (Buzz in): that's a wrong answer, and the question goes on.
  if (g.phase === 'open' && g.buzz) {
    const b = g.buzz;
    const p = g.players.get(b.playerId);
    const turns = turnsOf(currentQuestion(g)!);
    if (p && turns) endTurn(g, p, turns.verdict(b.ms, false), now);
    else dropTurn(g, b.playerId, now);
    return true;
  }
  if (g.phase === 'wager' || g.phase === 'intro' || g.phase === 'open' || g.phase === 'reveal' || g.phase === 'leaderboard' || g.phase === 'awards' || g.phase === 'duel' || g.phase === 'survival' || g.phase === 'deal' || g.phase === 'map' || g.phase === 'rest') {
    next(g, now);
    return true;
  }
  return false;
}

/** Longest an interruption can hold the game, should the big screen never say it's over. */
export const INTERRUPT_MAX_MS = 180_000;
/** The big screen's radio holds the game for its intruder (only on the map or in a break: nothing else can be held). */
export function setInterrupt(g: LiveGame, state: 'hold' | 'on' | null, now: number): void {
  const can = g.phase === 'map' || g.phase === 'rest';
  g.interrupt = state && can ? { on: state === 'on', until: g.interrupt?.until ?? now + INTERRUPT_MAX_MS } : null;
  // A game that goes on by itself waits too, then leaves a moment to read the screen.
  if (g.deadline !== null && can) g.deadline = g.interrupt ? Math.max(g.deadline, g.interrupt.until) : Math.min(g.deadline, now + AUTO_ADVANCE_MS);
}

/** Longest the phones are told to watch the opening film, should the big screen never say it's over. */
export const FILM_MAX_MS = 150_000;
/** The big screen's opening film: only in the lobby. */
export function setFilm(g: LiveGame, on: boolean, now: number): void {
  g.filmUntil = on && g.phase === 'lobby' ? now + FILM_MAX_MS : null;
}

/** Pausing freezes the clock: on resume every timestamp shifts by the pause length. */
export function setPaused(g: LiveGame, paused: boolean, now: number): void {
  if (paused === g.paused || isOver(g)) return;
  g.lastActivity = now;
  if (paused) {
    g.paused = true;
    g.pausedAt = now;
    g.remainingMs = g.deadline === null ? null : Math.max(0, g.deadline - now);
    g.deadline = null;
    return;
  }
  const delta = now - (g.pausedAt ?? now);
  if (g.wagerEndsAt !== null) g.wagerEndsAt += delta;
  if (g.introEndsAt !== null) g.introEndsAt += delta;
  if (g.introFrom !== null) g.introFrom += delta;
  if (g.openedAt !== null) g.openedAt += delta;
  if (g.closesAt !== null) g.closesAt += delta;
  if (g.buzz) {
    g.buzz.at += delta;
    if (g.buzz.endsAt !== null) g.buzz.endsAt += delta;
  }
  if (g.duel?.endsAt != null) g.duel.endsAt += delta;
  if (g.restEndsAt !== null) g.restEndsAt += delta;
  if (g.remainingMs !== null) g.deadline = now + g.remainingMs;
  g.paused = false;
  g.restored = false;
  g.pausedAt = null;
  g.remainingMs = null;
}

/**
 * A game back from a checkpoint (`savedAt`) after a restart. A running clock
 * is frozen as of the snapshot, so nobody loses answer time to the downtime,
 * and the host resumes once players have reconnected.
 */
export function restoreAfterRestart(g: LiveGame, savedAt: number): void {
  if (g.phase === 'lobby' || isOver(g)) return;
  // Everyone is offline now: a turn being played (Buzz in) is lost, its question goes on.
  if (g.buzz) resumeClock(g, savedAt);
  if (g.paused) {
    g.restored = true;
    return;
  }
  if (g.deadline === null) return; // waiting for the host's Next anyway
  g.paused = true;
  g.restored = true;
  g.pausedAt = savedAt;
  g.remainingMs = Math.max(0, g.deadline - savedAt);
  g.deadline = null;
}

// ------------------------------------------------------------------ answers

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

export function latencyCompMs(p: LivePlayer): number {
  return Math.min(MAX_LATENCY_COMP_MS, Math.round(median(p.rtts) / 2));
}

/**
 * Record a player's answer. The server's clock decides the response time
 * (minus capped latency compensation); first answer is final.
 */
export function submitAnswer(g: LiveGame, playerId: string, questionIndex: number, answer: unknown, now: number): Result {
  const p = g.players.get(playerId);
  if (!p) return err('not_in_game');
  if (g.paused) return err('paused');
  if (questionIndex !== g.questionIndex) return err('too_late');
  if (g.phase !== 'open') return err(g.phase === 'intro' ? 'wrong_phase' : 'too_late');
  if (p.answers.has(questionIndex)) return err('already_answered');
  if (!mayAnswer(g, p)) return err('not_dueling');
  const q = currentQuestion(g)!;
  if (turnsOf(q)) return turnAnswer(g, p, q, answer, now);
  if (now > g.closesAt! + ANSWER_GRACE_MS) return err('too_late');
  const sinceOpen = now - g.openedAt!;
  const responseMs = Math.min(q.timeLimitSec * 1000, Math.max(0, sinceOpen - latencyCompMs(p)));
  // Cash out: nothing after the crash.
  const cutoff = cutoffOf(q, questionSeed(g));
  if (cutoff !== null && responseMs >= cutoff) return err('too_late');
  // A mini game is replayed from the seed, only as far as it can have got by now.
  const accepted = acceptAnswer(q, answer, {
    seed: questionSeed(g),
    maxTicks: Math.floor((sinceOpen - CATCH_START_MS) / TICK_MS) + TICK_SLACK,
    elapsedMs: responseMs,
  });
  if (!accepted) return err('bad_request');
  p.answers.set(questionIndex, { answer: accepted.answer, fraction: grade(q, accepted.answer), responseMs, points: 0 });
  g.lastActivity = now;
  maybeCloseEarly(g, now);
  return { ok: true };
}

// -------------------------------------------------------------------- turns
// Buzz in: the first to buzz gets a turn and the question's clock stops; a
// right answer ends the question, a wrong one (or the turn running out) gives
// the others another go.

/** A player buzzes on the current buzzer question. */
export function buzzIn(g: LiveGame, playerId: string, questionIndex: number, now: number): Result {
  const p = g.players.get(playerId);
  if (!p) return err('not_in_game');
  if (g.paused) return err('paused');
  if (questionIndex !== g.questionIndex) return err('too_late');
  if (g.phase !== 'open') return err(g.phase === 'intro' ? 'wrong_phase' : 'too_late');
  const q = currentQuestion(g)!;
  const turns = turnsOf(q);
  if (!turns) return err('wrong_phase');
  if (p.answers.has(questionIndex)) return err('already_answered');
  if (!mayAnswer(g, p)) return err('not_dueling');
  // Someone else was first.
  if (g.buzz || g.closesAt === null || now > g.closesAt + ANSWER_GRACE_MS) return err('too_late');
  const ms = Math.min(q.timeLimitSec * 1000, Math.max(0, now - g.openedAt! - latencyCompMs(p)));
  const endsAt = turns.turnMs === null ? null : now + turns.turnMs;
  g.buzz = { playerId, at: now, ms, endsAt, left: Math.max(0, g.closesAt - now) };
  g.closesAt = null;
  g.deadline = endsAt === null ? null : endsAt + ANSWER_GRACE_MS;
  g.lastActivity = now;
  return { ok: true };
}

/** The answer of the player whose turn it is (options; a judged turn's comes from the host). */
function turnAnswer(g: LiveGame, p: LivePlayer, q: Question, answer: unknown, now: number): Result {
  const b = g.buzz;
  if (!b || b.playerId !== p.id || b.endsAt === null) return err('wrong_phase');
  if (now > b.endsAt + ANSWER_GRACE_MS) return err('too_late');
  // The response time is when they buzzed.
  const accepted = acceptAnswer(q, answer, { seed: questionSeed(g), maxTicks: 0, elapsedMs: b.ms });
  if (!accepted) return err('bad_request');
  endTurn(g, p, accepted.answer, now);
  return { ok: true };
}

/** The host marks the turn's spoken answer right or wrong (judged buzzer questions). */
export function judge(g: LiveGame, questionIndex: number, right: boolean, now: number): Result {
  if (g.paused) return err('paused');
  if (g.phase !== 'open' || questionIndex !== g.questionIndex) return err('wrong_phase');
  const b = g.buzz;
  const turns = turnsOf(currentQuestion(g)!);
  if (!b || !turns || turns.turnMs !== null) return err('wrong_phase');
  const p = g.players.get(b.playerId);
  if (!p) {
    dropTurn(g, b.playerId, now);
    return err('not_in_game');
  }
  endTurn(g, p, turns.verdict(b.ms, right), now);
  return { ok: true };
}

/** The turn's answer is in: a right one ends the question, otherwise its clock goes on. */
function endTurn(g: LiveGame, p: LivePlayer, answer: Answer, now: number): void {
  const q = currentQuestion(g)!;
  const fraction = grade(q, answer);
  p.answers.set(g.questionIndex, { answer, fraction, responseMs: g.buzz!.ms, points: 0 });
  g.lastActivity = now;
  if (fraction === 1) return closeQuestion(g, now);
  resumeClock(g, now);
  maybeCloseEarly(g, now);
}

/** The player with the turn left: nobody answered, the question goes on (they may buzz again). */
function dropTurn(g: LiveGame, playerId: string, now: number): void {
  if (g.phase === 'open' && g.buzz?.playerId === playerId) resumeClock(g, now);
}

/** End the turn and restart the question's clock where it stopped (paused: as of the pause). */
function resumeClock(g: LiveGame, now: number): void {
  const b = g.buzz;
  if (!b) return;
  const t = g.paused ? (g.pausedAt ?? now) : now;
  g.buzz = null;
  // The turn didn't count as question time (later buzzers' response times).
  g.openedAt! += Math.max(0, t - b.at);
  g.closesAt = t + b.left;
  if (g.paused) g.remainingMs = b.left + ANSWER_GRACE_MS;
  else g.deadline = g.closesAt + ANSWER_GRACE_MS;
}

/** Points a player starts (or joins) with. Games saved before the setting existed have none. */
export const startScore = (g: LiveGame): number => g.doc.settings.startScore ?? 0;

/** How the current question's wager bets: the final phase (from `finalFrom`) or the quiz's mode (older saved games: `share`). */
export function wagerMode(g: LiveGame): WagerMode {
  const from = g.doc.settings.finalFrom ?? 0;
  if (from > 0 && g.questionIndex + 1 >= from) return 'final';
  return g.doc.settings.wagerMode ?? 'share';
}

/** The bet buttons' `share` values for the current question. */
export function wagerShares(g: LiveGame): readonly number[] {
  const mode = wagerMode(g);
  return mode === 'ladder' ? LADDER_SHARES : mode === 'final' ? FINAL_SHARES : WAGER_SHARES;
}

/** Ladder wagers: a player's zone and the most they may bet on the current question. */
export function wagerOffer(g: LiveGame, p: LivePlayer): { zone: WagerZone; cap: number } | null {
  const q = currentQuestion(g);
  if (wagerMode(g) !== 'ladder' || !q || !isWager(q)) return null;
  const zone = wagerZone(p.score, [...g.players.values()].map((o) => o.score));
  return { zone, cap: ladderCap(p.score, q.points, zone) };
}

/** Place a bet on the current wager question. The stake is fixed now; first bet is final. */
export function submitBet(g: LiveGame, playerId: string, questionIndex: number, share: unknown, now: number): Result {
  const p = g.players.get(playerId);
  if (!p) return err('not_in_game');
  if (g.paused) return err('paused');
  if (questionIndex !== g.questionIndex || g.phase !== 'wager') return err('too_late');
  if (p.bets.has(questionIndex)) return err('already_answered');
  if (!(wagerShares(g) as readonly unknown[]).includes(share)) return err('bad_request');
  const q = currentQuestion(g)!;
  const offer = wagerOffer(g, p);
  const amount = offer
    ? ladderStake(offer.cap, share as number)
    : wagerMode(g) === 'final'
      ? finalStake(p.score, q.points, share as number)
      : wagerStake(p.score, q.points, share as number);
  p.bets.set(questionIndex, { share: share as number, amount, delta: null });
  g.lastActivity = now;
  maybeCloseEarly(g, now);
  return { ok: true };
}

/** Move on as soon as every connected player has answered (or, in the wager phase, bet). */
export function maybeCloseEarly(g: LiveGame, now: number): void {
  if (g.phase === 'duel' && g.duel?.stage === 'vs' && !g.paused) {
    // Everyone has backed someone: no need to wait for the clock.
    const backers = [...g.players.values()].filter((p) => p.connected && !isDuellist(g, p.id));
    if (backers.length && backers.every((p) => g.duel!.bets[p.id])) startDuelQuestion(g, now);
    return;
  }
  if ((g.phase !== 'open' && g.phase !== 'wager') || g.paused) return;
  // In a duel only its two answer. In the final round those out (ghosts) may answer, but only those who can still come back are waited for.
  const connected = [...g.players.values()].filter((p) => p.connected && mayAnswer(g, p) && (g.survival?.stage !== 'play' || isAlive(g, p.id) || ghostRun(g, p.id) !== null));
  if (!connected.length) return;
  const i = g.questionIndex;
  if (g.phase === 'open' && connected.every((p) => p.answers.has(i))) closeQuestion(g, now);
  else if (g.phase === 'wager' && connected.every((p) => p.bets.has(i))) enterIntro(g, now);
}

/** The answers to the current question, for the type's summary (reveal, host tally). */
export function answerEntries(g: LiveGame) {
  const out: { name: string; answer: Answer; fraction: number; responseMs: number }[] = [];
  for (const p of g.players.values()) {
    const a = p.answers.get(g.questionIndex);
    if (a) out.push({ name: p.name, answer: a.answer, fraction: a.fraction, responseMs: a.responseMs });
  }
  return out;
}

export function answeredCount(g: LiveGame): number {
  let n = 0;
  for (const p of g.players.values()) if (p.answers.has(g.questionIndex)) n++;
  return n;
}

/**
 * Score desc, then faster total correct time, then who joined first. Once the final elimination
 * round starts, its order comes first: those still in (most lives first), then the fallen, last
 * to fall first; the score only breaks ties.
 */
export function rankings(g: LiveGame): LivePlayer[] {
  const byScore = (a: LivePlayer, b: LivePlayer) => b.score - a.score || a.correctMs - b.correctMs || a.joinedAt - b.joinedAt;
  const s = g.survival;
  if (!s) return [...g.players.values()].sort(byScore);
  const key = (p: LivePlayer) => (s.start[p.id] === undefined ? -1 : isAlive(g, p.id) ? 1000 + s.lives[p.id] : (s.outAt[p.id] ?? 0));
  return [...g.players.values()].sort((a, b) => key(b) - key(a) || byScore(a, b));
}

// -------------------------------------------------------------------- duels
// After every `duelEvery` questions the leader picks two players (those who
// haven't duelled first) for a 1 v 1, best of 3, on duel questions that aren't
// about either of them. Only the two answer; the others back one of them. The
// winner takes `duelSteal` points from the loser.

export const isDuellist = (g: LiveGame, playerId: string) => !!g.duel && (g.duel.a === playerId || g.duel.b === playerId);

/** Whether a player may answer now: anyone, except during a duel's questions (only its two, unless the others play along: duelWatchBonus). */
const mayAnswer = (g: LiveGame, p: LivePlayer) => g.duel?.stage !== 'play' || isDuellist(g, p.id) || (g.doc.settings.duelWatchBonus ?? 0) > 0;

/** What a player can still lose: never below the quiz's floor (and never below 0). */
const losableOf = (g: LiveGame, p: LivePlayer) => Math.max(0, p.score - (g.doc.settings.scoreFloor ?? 0));

/** A duel question for these two: about neither of them. */
const duelQuestionFor = (g: LiveGame, ids: (string | null)[]) => {
  const names = new Set(ids.flatMap((id) => (id ? [g.players.get(id)?.person?.toLowerCase() ?? ''] : [])));
  return g.duelPool.findIndex((q) => !q.subject || !names.has(q.subject.toLowerCase()));
};

function duelDue(g: LiveGame): boolean {
  const every = g.doc.settings.duelEvery ?? 0;
  const here = [...g.players.values()].filter((p) => p.connected).length;
  return every > 0 && g.sinceDuel >= every && g.duelPool.length > 0 && here >= 2;
}

/** Who may be picked: those here who haven't duelled (while two are left), else anyone here. */
export function duelEligible(g: LiveGame): LivePlayer[] {
  const here = rankings(g).filter((p) => p.connected);
  const d = g.duel;
  if (d?.fixed) return here.filter((p) => p.id !== d.fixed);
  const fresh = here.filter((p) => !g.duelled.includes(p.id));
  return fresh.length >= 2 ? fresh : here;
}

/** The leader picks who duels. False (and no duel) if there aren't two players to duel. */
function startDuel(g: LiveGame, now: number): boolean {
  const here = rankings(g).filter((p) => p.connected);
  if (here.length < 2) return false;
  const fresh = here.filter((p) => !g.duelled.includes(p.id));
  g.sinceDuel = 0;
  g.duelCount++;
  g.duel = {
    number: g.duelCount,
    stage: 'pick',
    picker: here[0].id,
    // The last one who hasn't duelled duels now; the leader only picks the rival.
    fixed: fresh.length === 1 ? fresh[0].id : null,
    a: null,
    b: null,
    wins: [0, 0],
    played: 0,
    point: null,
    winner: null,
    steal: 0,
    bets: {},
    endsAt: now + DUEL_PICK_MS,
  };
  g.phase = 'duel';
  g.reveal = null;
  g.deadline = g.duel.endsAt;
  return true;
}

/** The leader's pick: two players (or the fixed duellist's rival). */
export function pickDuel(g: LiveGame, playerId: string, players: unknown, now: number): Result {
  const d = g.duel;
  if (g.paused) return err('paused');
  if (g.phase !== 'duel' || d?.stage !== 'pick') return err('wrong_phase');
  if (d.picker !== playerId) return err('forbidden');
  if (!Array.isArray(players) || !players.every((x) => typeof x === 'string')) return err('bad_request');
  const ids = [...new Set(players as string[])];
  const ok = new Set(duelEligible(g).map((p) => p.id));
  if (ids.length !== (d.fixed ? 1 : 2) || !ids.every((id) => ok.has(id))) return err('bad_request');
  setDuellists(g, d.fixed ?? ids[0], d.fixed ? ids[0] : ids[1], now);
  return { ok: true };
}

/** Nobody picked in time (or the host moved on): the server picks among those who may duel. */
function autoPick(g: LiveGame, now: number): void {
  const d = g.duel!;
  const pool = duelEligible(g);
  const shuffled = pool.map((p) => ({ p, k: Math.random() })).sort((x, y) => x.k - y.k).map((x) => x.p);
  const a = d.fixed ?? shuffled[0]?.id;
  const b = shuffled.find((p) => p.id !== a)?.id;
  if (!a || !b) return endDuelEarly(g, now);
  setDuellists(g, a, b, now);
}

function setDuellists(g: LiveGame, a: string, b: string, now: number): void {
  const d = g.duel!;
  // No question left that isn't about one of them: no duel after all.
  if (duelQuestionFor(g, [a, b]) < 0) return endDuelEarly(g, now);
  d.a = a;
  d.b = b;
  for (const id of [a, b]) if (!g.duelled.includes(id)) g.duelled.push(id);
  d.stage = 'vs';
  d.endsAt = now + DUEL_VS_MS;
  g.deadline = d.endsAt;
  g.lastActivity = now;
}

/** Back a duellist (VS stage, not one of them). */
export function betDuel(g: LiveGame, playerId: string, side: unknown, now: number): Result {
  const d = g.duel;
  if (!g.players.has(playerId)) return err('not_in_game');
  if (g.paused) return err('paused');
  if (g.phase !== 'duel' || d?.stage !== 'vs') return err('wrong_phase');
  if (side !== 'a' && side !== 'b') return err('bad_request');
  if (isDuellist(g, playerId)) return err('forbidden');
  if (d.bets[playerId]) return err('already_answered');
  d.bets[playerId] = side;
  g.lastActivity = now;
  maybeCloseEarly(g, now);
  return { ok: true };
}

/** The next duel question goes into the game right after the current one, and opens. */
function startDuelQuestion(g: LiveGame, now: number): void {
  const d = g.duel!;
  const k = duelQuestionFor(g, [d.a, d.b]);
  if (k < 0) return finishDuel(g, now);
  const [q] = g.duelPool.splice(k, 1);
  const at = g.questionIndex + 1;
  // Never a bet inside a duel: the duel is the bet.
  const questions = [...g.doc.questions];
  questions.splice(at, 0, { ...q, wager: false });
  // The final phase starts at a question number: it moves along with the questions after it.
  const from = g.doc.settings.finalFrom ?? 0;
  const settings = from > at ? { ...g.doc.settings, finalFrom: from + 1 } : g.doc.settings;
  g.doc = { ...g.doc, settings, questions };
  d.stage = 'play';
  d.point = null;
  d.endsAt = null;
  enterQuestion(g, at, now);
}

/** A duel question closes: its point goes to the one who got it right (both: the faster). Scores don't move yet. */
function closeDuelQuestion(g: LiveGame, now: number): void {
  const q = currentQuestion(g)!;
  const i = g.questionIndex;
  const d = g.duel!;
  g.buzz = null;
  const timeOf = (id: string | null) => {
    const a = id ? g.players.get(id)?.answers.get(i) : undefined;
    return a && a.fraction === 1 ? a.responseMs : null;
  };
  const [ta, tb] = [timeOf(d.a), timeOf(d.b)];
  d.point = ta !== null && (tb === null || ta <= tb) ? 'a' : tb !== null ? 'b' : null;
  if (d.point) d.wins[d.point === 'a' ? 0 : 1]++;
  d.played++;
  // The others playing along: a few points each when right (not on a question about themselves).
  const watch = g.doc.settings.duelWatchBonus ?? 0;
  const subject = subjectOf(g, q);
  for (const p of g.players.values()) {
    if (isDuellist(g, p.id)) continue;
    const a = p.answers.get(i);
    const points = watch > 0 && a?.fraction === 1 && p !== subject ? watch : 0;
    p.score += points;
    p.lastResult = { questionIndex: i, answered: !!a, fraction: a?.fraction ?? 0, points, streak: p.streak, comebackBonus: 0, wager: null };
  }
  const answered = [...g.players.values()].filter((p) => p.answers.has(i)).length;
  for (const id of [d.a, d.b]) {
    const p = id ? g.players.get(id) : undefined;
    if (!p) continue;
    const a = p.answers.get(i);
    if (a && a.fraction === 1) {
      p.correctCount++;
      p.correctMs += a.responseMs;
    }
    p.lastResult = { questionIndex: i, answered: !!a, fraction: a?.fraction ?? 0, points: 0, streak: p.streak, comebackBonus: 0, wager: null };
  }
  const seed = questionSeed(g);
  g.reveal = { solution: solutionOf(q), summary: summarizeAnswers(q, answerEntries(g), { seed }), answered, explanation: q.explanation, fooled: null, shamed: null };
  g.phase = 'reveal';
  g.deadline = g.doc.settings.autoAdvance ? now + AUTO_ADVANCE_MS : null;
}

function afterDuelQuestion(g: LiveGame, now: number): void {
  const d = g.duel!;
  const decided = Math.max(...d.wins) >= DUEL_WINS;
  if (decided || d.played >= DUEL_MAX_QUESTIONS) return finishDuel(g, now);
  startDuelQuestion(g, now);
}

/** The duel's result: the winner takes points from the loser; right backers win a bonus. */
function finishDuel(g: LiveGame, now: number): void {
  const d = g.duel!;
  const s = g.doc.settings;
  const i = g.questionIndex;
  d.winner = d.wins[0] > d.wins[1] ? 'a' : d.wins[1] > d.wins[0] ? 'b' : null;
  g.prevRanks = new Map(rankings(g).map((p, r) => [p.id, r + 1]));
  const winner = d.winner ? g.players.get(d.winner === 'a' ? d.a! : d.b!) : undefined;
  const loser = d.winner ? g.players.get(d.winner === 'a' ? d.b! : d.a!) : undefined;
  d.steal = winner && loser ? Math.min(s.duelSteal ?? 300, losableOf(g, loser)) : 0;
  const base = (p: LivePlayer): QuestionResult => ({ questionIndex: i, answered: false, fraction: 0, points: 0, streak: p.streak, comebackBonus: 0, wager: null });
  if (winner && loser) {
    winner.score += d.steal;
    loser.score -= d.steal;
    winner.lastResult = { ...base(winner), points: d.steal, duel: { role: 'won', delta: d.steal } };
    loser.lastResult = { ...base(loser), points: -d.steal, duel: { role: 'lost', delta: -d.steal } };
  } else {
    for (const id of [d.a, d.b]) {
      const p = id ? g.players.get(id) : undefined;
      if (p) p.lastResult = { ...base(p), duel: { role: 'draw', delta: 0 } };
    }
  }
  const bonus = s.duelBetBonus ?? 100;
  for (const p of g.players.values()) {
    if (isDuellist(g, p.id)) continue;
    const bet = d.bets[p.id];
    const right = !!bet && bet === d.winner;
    if (right) p.score += bonus;
    p.lastResult = bet ? { ...base(p), points: right ? bonus : 0, duel: { role: right ? 'bet_won' : 'bet_lost', delta: right ? bonus : 0 } } : base(p);
  }
  rankings(g).forEach((p, r) => {
    while (p.ranks.length < i) p.ranks.push(null);
    p.ranks[i] = r + 1;
  });
  d.stage = 'result';
  d.endsAt = null;
  g.phase = 'duel';
  g.reveal = null;
  g.deadline = s.autoAdvance ? now + AUTO_ADVANCE_MS : null;
}

/** The pick couldn't make a duel: carry on with the game. */
function endDuelEarly(g: LiveGame, now: number): void {
  g.duel = null;
  nextQuestion(g, now);
}

/** Next (host) or the clock in a duel's own screens. */
function duelNext(g: LiveGame, now: number): void {
  const d = g.duel;
  if (!d) return nextQuestion(g, now);
  if (d.stage === 'pick') return autoPick(g, now);
  if (d.stage === 'vs') return startDuelQuestion(g, now);
  // Result → the board, with the stolen points.
  g.duel = null;
  g.mapDue = twoDeals(g);
  g.phase = 'leaderboard';
  g.deadline = g.doc.settings.autoAdvance ? now + AUTO_ADVANCE_MS : null;
}

// ------------------------------------------------------------ two deals of lives
// settings.phaseLives + finalFrom + the last-one-standing round: when the first phase ends its places
// win lives and everyone goes back to the starting score; when the final phase ends its own places
// win more (plus one for a comeback from the first phase's last), and the first phase's points come
// back for the podium's medals. The map comes at the start, after each duel and after each deal.

/** What place `i` (0 = first) gets from a table of lives. */
const byPlace = (table: readonly number[], i: number) => table[Math.min(i, table.length - 1)] ?? 0;

/** This game deals lives twice. */
export const twoDeals = (g: LiveGame) =>
  !!g.deals || (!!g.doc.settings.phaseLives?.length && (g.doc.settings.finalFrom ?? 0) > 1 && (g.doc.settings.finalFrom ?? 0) <= g.doc.questions.length && survivalReady(g));

/** The first phase just played its last question. */
const firstDealDue = (g: LiveGame) => !g.deals && twoDeals(g) && g.questionIndex + 1 === (g.doc.settings.finalFrom ?? 0) - 1;
/** The final phase too. */
const secondDealDue = (g: LiveGame) => g.deals?.number === 1 && g.questionIndex >= g.doc.questions.length - 1;

/**
 * The host's way out when the table flags: what is on (a question, a duel) is the last of its phase, and its lives
 * come next. On a screen between questions, the next question is. The rest of the phase's questions are dropped.
 */
export function endPhase(g: LiveGame, now: number): Result {
  if (g.phase === 'lobby' || isOver(g) || g.survival || !twoDeals(g) || g.deals?.number === 2) return err('wrong_phase');
  const phase = g.deals ? 2 : 1;
  const from = (g.doc.settings.finalFrom ?? 1) - 1; // index of the second phase's first question
  const between = g.phase === 'deal' || g.phase === 'rest' || g.phase === 'map';
  const keep = Math.max(phase === 1 ? 0 : from, g.questionIndex + (between ? 1 : 0)); // the last one played; each phase has at least one
  const tail = phase === 1 ? g.doc.questions.slice(from) : [];
  const head = g.doc.questions.slice(0, Math.min(keep + 1, phase === 1 ? from : g.doc.questions.length));
  g.doc = { ...g.doc, questions: [...head, ...tail], settings: phase === 1 ? { ...g.doc.settings, finalFrom: head.length + 1 } : g.doc.settings };
  // The breaks it jumped over don't pile up after the lives: only the last one is left.
  if (phase === 1) g.rests = Math.max(g.rests, restMarks(g, normalCount(g, 0, head.length)).length - 1);
  g.cut = phase;
  g.lastActivity = now;
  return { ok: true };
}

/** On to the next question, through the deal or the map when it's their turn. */
function nextQuestion(g: LiveGame, now: number): void {
  if (firstDealDue(g)) return dealLives(g, 1, now);
  if (secondDealDue(g)) return dealLives(g, 2, now);
  if (restDue(g)) return startRest(g, 'break', now);
  if (g.mapDue || halfway(g)) return showMap(g, now);
  enterQuestion(g, g.questionIndex + 1, now);
}

/** After how many of the first phase's questions each break comes, in order (its deal comes before one at the end). */
export const restMarks = (g: LiveGame, total: number): number[] => [...(g.doc.settings.restAt ?? [])].sort((a, b) => a - b).map((pct) => Math.max(1, Math.round((total * pct) / 100)));
/** Normal questions (not a duel's or the final round's) among these. */
export const normalCount = (g: LiveGame, from: number, to: number) => g.doc.questions.slice(from, to).filter((q) => !q.duel && !q.survival).length;

function restDue(g: LiveGame): boolean {
  if (!twoDeals(g) || g.deals?.number === 2) return false;
  const first = (g.doc.settings.finalFrom ?? 1) - 1;
  const total = normalCount(g, 0, first);
  const mark = restMarks(g, total)[g.rests];
  return mark !== undefined && normalCount(g, 0, Math.min(first, g.questionIndex + 1)) >= mark;
}

function startRest(g: LiveGame, kind: RestKind, now: number): void {
  g.rests++;
  g.restKind = kind;
  g.phase = 'rest';
  g.reveal = null;
  g.restEndsAt = now + REST_MS;
  g.deadline = g.doc.settings.autoAdvance ? g.restEndsAt : null;
  g.lastActivity = now;
}

function dealLives(g: LiveGame, number: 1 | 2, now: number): void {
  const s = g.doc.settings;
  const ranked = rankings(g);
  const table = (number === 1 ? s.phaseLives : s.survivalLives) ?? [];
  const before = g.deals;
  // Whoever came in after the first deal has what its last place got.
  const had = (id: string) => (number === 1 ? 0 : (before?.lives[id] ?? byPlace(s.phaseLives ?? [], Infinity)));
  const least = byPlace(table, Infinity);
  const rows = ranked.map((p, i) => {
    const comeback = number === 2 && !!before?.last.includes(p.id) && byPlace(table, i) > least;
    return { playerId: p.id, rank: i + 1, score: p.score, had: had(p.id), gained: byPlace(table, i) + (comeback ? 1 : 0), comeback };
  });
  const lives = Object.fromEntries(rows.map((r) => [r.playerId, r.had + r.gained]));
  if (number === 1) {
    // Never more than the bottom third: in a small game "the last five" would be everyone.
    const n = Math.min(s.comebackLast ?? 0, Math.floor(ranked.length / 3));
    g.deals = { number, lives, last: n ? ranked.slice(-n).map((p) => p.id) : [], banked: Object.fromEntries(ranked.map((p) => [p.id, p.score])), rows };
    for (const p of ranked) p.score = startScore(g);
    // A duel waits its full turn in the new phase.
    g.sinceDuel = 0;
  } else {
    g.deals = { ...before!, number, lives, rows };
    addBank(g);
  }
  g.prevRanks = new Map();
  g.phase = 'deal';
  g.reveal = null;
  g.deadline = s.autoAdvance ? now + AUTO_ADVANCE_MS * 2 : null;
}

/** The first phase's points go back in, once: the final score is what both phases won. */
function addBank(g: LiveGame): void {
  if (!g.deals) return;
  for (const [id, n] of Object.entries(g.deals.banked)) {
    const p = g.players.get(id);
    // Someone who lost nearly everything twice would end up below nothing: the floor holds here too.
    if (p) p.score = Math.max(g.doc.settings.scoreFloor ?? 0, p.score + n - startScore(g));
  }
  g.deals.banked = {};
}

/** Halfway through the second phase the map comes once, even without a duel (their questions may have run out). */
function halfway(g: LiveGame): boolean {
  if (g.midMap || g.deals?.number !== 1) return false;
  const first = (g.doc.settings.finalFrom ?? 1) - 1;
  const total = normalCount(g, first, g.doc.questions.length);
  return total >= 4 && normalCount(g, first, g.questionIndex + 1) >= Math.floor(total / 2);
}

function showMap(g: LiveGame, now: number): void {
  g.mapDue = false;
  if (g.deals?.number === 1 && g.questionIndex + 1 >= (g.doc.settings.finalFrom ?? 1)) g.midMap = true;
  g.phase = 'map';
  g.reveal = null;
  g.deadline = g.doc.settings.autoAdvance ? now + AUTO_ADVANCE_MS : null;
}

// ------------------------------------------------------------ last one standing
// After the last question every player gets lives by their place (settings.survivalLives) and the
// questions marked `survival` come one by one: a wrong answer (or none) costs a life; from the
// question after `survivalSuddenAfter`, every life left. When everyone still in gets one wrong,
// nobody loses anything; a question about a player still in costs them nothing. Those out keep
// answering as ghosts: with `survivalReviveRun`, that many right in a row bring them back once with one life. The last one standing wins the whole game, and the
// order they fell in is the final ranking (`rankings`). No points move.

export const isAlive = (g: LiveGame, playerId: string) => (g.survival?.lives[playerId] ?? 0) > 0;
const aliveCount = (g: LiveGame) => Object.values(g.survival?.lives ?? {}).filter((n) => n > 0).length;

/** The quiz has the round, its questions are there and two can play it. */
export const survivalReady = (g: LiveGame) => !g.survival && !!g.doc.settings.survivalLives?.length && g.survivalPool.length > 0 && g.players.size >= 2;

/** After the last question: the round starts, if the quiz has one and there are two to play it. */
function startSurvival(g: LiveGame, now: number): boolean {
  const table = g.doc.settings.survivalLives ?? [];
  const ranked = rankings(g);
  if (!survivalReady(g)) return false;
  const start: Record<string, number> = {};
  ranked.forEach((p, i) => (start[p.id] = g.deals?.number === 2 ? (g.deals.lives[p.id] ?? 1) : byPlace(table, i)));
  g.prevRanks = new Map(ranked.map((p, r) => [p.id, r + 1]));
  g.survival = { stage: 'intro', start, lives: { ...start }, outAt: {}, played: 0, lost: {}, saved: false, immune: null, ghosts: [], winner: null, ghostRight: {}, run: {}, revived: [], back: [] };
  g.phase = 'survival';
  g.reveal = null;
  g.deadline = null;
  g.lastActivity = now;
  return true;
}

/** The round's next question goes into the game after the current one, and opens (one about a player who is out, if any). */
function startSurvivalQuestion(g: LiveGame, now: number): void {
  const s = g.survival!;
  if (!g.survivalPool.length) return finishSurvival(g, now);
  const alive = new Set([...g.players.values()].flatMap((p) => (isAlive(g, p.id) && p.person ? [p.person.toLowerCase()] : [])));
  const k = Math.max(0, g.survivalPool.findIndex((q) => !q.subject || !alive.has(q.subject.toLowerCase())));
  const [q] = g.survivalPool.splice(k, 1);
  const at = g.questionIndex + 1;
  const questions = [...g.doc.questions];
  questions.splice(at, 0, { ...q, wager: false });
  g.doc = { ...g.doc, questions };
  s.stage = 'play';
  s.lost = {};
  s.saved = false;
  s.immune = null;
  s.ghosts = [];
  s.back = [];
  enterQuestion(g, at, now);
}

/**
 * A ghost's right answers in a row, if they can still come back: once each, and only if there are enough questions
 * left up to `survivalReviveUntil` (the one on screen included). Otherwise null.
 */
export function ghostRun(g: LiveGame, playerId: string): number | null {
  const s = g.survival;
  const need = g.doc.settings.survivalReviveRun ?? 0;
  if (!s || !need || s.stage !== 'play' || s.start[playerId] === undefined || isAlive(g, playerId) || s.revived.includes(playerId)) return null;
  const run = s.run[playerId] ?? 0;
  return s.played + (need - run) <= (g.doc.settings.survivalReviveUntil ?? 0) ? run : null;
}

/** A question of the round closes: lives go (or nobody's do); no points move. */
function closeSurvivalQuestion(g: LiveGame, now: number): void {
  const s = g.survival!;
  const q = currentQuestion(g)!;
  const i = g.questionIndex;
  g.buzz = null;
  s.played++;
  const after = g.doc.settings.survivalSuddenAfter ?? 0;
  const sudden = after > 0 && s.played > after;
  const right = (p: LivePlayer) => p.answers.get(i)?.fraction === 1;
  const inIt = [...g.players.values()].filter((p) => s.start[p.id] !== undefined);
  const alive = inIt.filter((p) => isAlive(g, p.id));
  const subject = subjectOf(g, q);
  s.immune = subject && isAlive(g, subject.id) ? subject.id : null;
  // Their answer was only a bluff (as in any question about someone).
  if (subject) subject.answers.delete(i);
  const atStake = alive.filter((p) => p.id !== s.immune);
  // Everyone still in wrong: nobody loses (there'd be no one left). Whose question it is survives it anyway.
  s.saved = !s.immune && atStake.length > 0 && !atStake.some(right);
  s.lost = {};
  if (!s.saved)
    for (const p of atStake) {
      if (right(p)) continue;
      const lost = sudden ? s.lives[p.id] : 1;
      s.lost[p.id] = lost;
      s.lives[p.id] -= lost;
      if (s.lives[p.id] <= 0) s.outAt[p.id] = s.played;
    }
  s.ghosts = inIt.filter((p) => !alive.includes(p) && right(p)).map((p) => p.id);
  for (const id of s.ghosts) s.ghostRight[id] = (s.ghostRight[id] ?? 0) + 1;
  // Ghosts on their way back: one more in a row, or from scratch (a question about them leaves it as it was).
  s.back = [];
  const need = g.doc.settings.survivalReviveRun ?? 0;
  const on = aliveCount(g) > 1; // with one left it's over: nobody comes back to a finished round
  for (const p of inIt) {
    if (!need || alive.includes(p) || p === subject || s.revived.includes(p.id)) continue;
    s.run[p.id] = right(p) ? (s.run[p.id] ?? 0) + 1 : 0;
    if (on && s.run[p.id] >= need && s.played <= (g.doc.settings.survivalReviveUntil ?? 0)) {
      s.lives[p.id] = 1;
      delete s.outAt[p.id];
      s.revived.push(p.id);
      s.back.push(p.id);
    }
  }
  let answered = 0;
  for (const p of g.players.values()) {
    const a = p.answers.get(i);
    if (a) answered++;
    const was = alive.includes(p);
    p.lastResult = {
      questionIndex: i,
      answered: !!a,
      fraction: a?.fraction ?? 0,
      points: 0,
      streak: p.streak,
      comebackBonus: 0,
      wager: null,
      survival: { lives: s.lives[p.id] ?? 0, lost: s.lost[p.id] ?? 0, out: was && !isAlive(g, p.id), ghost: !was, immune: s.immune === p.id, saved: s.saved && was, ...(was ? {} : { back: s.back.includes(p.id), run: ghostRun(g, p.id) }) },
    };
  }
  const seed = questionSeed(g);
  g.reveal = { solution: solutionOf(q), summary: summarizeAnswers(q, answerEntries(g), { seed }), answered, explanation: q.explanation, fooled: null, shamed: null };
  g.phase = 'reveal';
  g.deadline = g.doc.settings.autoAdvance ? now + AUTO_ADVANCE_MS : null;
}

function afterSurvivalQuestion(g: LiveGame, now: number): void {
  if (aliveCount(g) <= 1 || !g.survivalPool.length) return finishSurvival(g, now);
  startSurvivalQuestion(g, now);
}

/** One left (or no questions left: most lives wins, then points): the winner's screen, then the podium. */
function finishSurvival(g: LiveGame, now: number): void {
  const s = g.survival!;
  s.stage = 'result';
  s.winner = rankings(g)[0]?.id ?? null;
  g.phase = 'survival';
  g.reveal = null;
  g.deadline = null;
  g.lastActivity = now;
}
