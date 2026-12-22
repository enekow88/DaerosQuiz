// Redaction: the ONLY way game state leaves the server. Players get
// publicView (identical for everyone, no correct answers before REVEAL) and
// their own selfView; the host's control screen gets hostView.
import type { ShownAward } from '../../../shared/awards';
import type { BuzzInfo, DuelInfo, DuelPlayer, HostGameState, LeaderboardEntry, PlayerSelf, PublicGameState, SurvivalInfo, WagerInfo } from '../../../shared/protocol';
import { isPlayed, isWager, seededShuffle, solutionOf, summarizeAnswers, toPublicQuestion } from '../../../shared/questionTypes';
import { playerCard } from './awards';
import { answerEntries, answeredCount, buttonlessQuestions, currentQuestion, duelEligible, isAlive, isDuellist, isOver, survivalReady, questionSeed, rankings, reactionsAllowed, wagerMode, wagerOffer, wagerShares, type LiveGame, type LivePlayer } from './engine';

/** Everyone at a dinner-sized game (the lunch: 15). */
const LEADERBOARD_SIZE = 16;
const SHOWS_QUESTION = new Set(['intro', 'open', 'reveal']);
const SHOWS_BOARD = new Set(['leaderboard', 'podium', 'awards', 'ended']);
/** A wager question's bet stays on screen from betting until its reveal. */
const SHOWS_WAGER = new Set(['wager', 'intro', 'open', 'reveal']);

export function publicView(g: LiveGame, now: number, ranked = rankings(g)): PublicGameState {
  const q = currentQuestion(g);
  // A covered picture: only the covered copy until the reveal.
  let question = q && SHOWS_QUESTION.has(g.phase) ? toPublicQuestion(q, g.phase === 'reveal') : null;
  // During the read-only intro, players see the question but not the answers.
  if (question && g.phase === 'intro') question = { ...question, options: undefined, match: undefined };
  return {
    pin: g.pin,
    title: g.title,
    language: g.doc.language ?? 'es',
    phase: g.phase,
    paused: g.paused,
    pausedAt: g.paused ? g.pausedAt : null,
    restored: g.restored,
    locked: g.locked,
    playerCount: g.players.size,
    answeredCount: g.phase === 'open' || g.phase === 'reveal' ? answeredCount(g) : 0,
    questionIndex: g.questionIndex,
    questionCount: g.doc.questions.length,
    question,
    introEndsAt: g.introEndsAt,
    readMs: g.doc.settings.readSeconds * 1000,
    openedAt: g.openedAt,
    closesAt: g.closesAt,
    // Only once it's open: knowing the rain during the intro would be a head start.
    playSeed: q && g.phase === 'open' && isPlayed(q.type) ? questionSeed(g) : null,
    buzz: buzzInfo(g),
    reveal: g.phase === 'reveal' ? g.reveal : null,
    leaderboard: SHOWS_BOARD.has(g.phase) ? board(g, ranked) : null,
    reactions: reactionsAllowed(g),
    wager: wagerInfo(g),
    awards: shownAwards(g),
    awardIndex: g.awardIndex,
    awardCount: g.awards.length,
    duel: duelInfo(g),
    survival: survivalInfo(g, ranked),
    survivalLives: survivalReady(g) ? (g.doc.settings.survivalLives ?? null) : null,
    lastStanding: !!g.survival,
    serverNow: now,
  };
}

/** The duel for every screen: who's in it and the score; the backers only as counts. */
function duelInfo(g: LiveGame): DuelInfo | null {
  const d = g.duel;
  if (!d) return null;
  const who = (id: string | null): DuelPlayer | null => {
    const p = id ? g.players.get(id) : undefined;
    return p ? { playerId: p.id, name: p.name, person: p.person ?? null } : null;
  };
  const ranked = rankings(g);
  const side = (id: string | null, wins: number) => {
    const p = who(id);
    const r = ranked.findIndex((x) => x.id === id);
    return p ? { ...p, wins, rank: r + 1, score: ranked[r]?.score ?? 0 } : null;
  };
  const bets = Object.values(d.bets);
  const backers = (s: 'a' | 'b') => Object.entries(d.bets).flatMap(([id, b]) => (b === s ? [who(id)].filter((x): x is DuelPlayer => !!x) : []));
  return {
    number: d.number,
    stage: d.stage,
    picker: d.stage === 'pick' ? who(d.picker) : null,
    eligible: d.stage === 'pick' ? duelEligible(g).map((p) => ({ playerId: p.id, name: p.name, person: p.person ?? null })) : [],
    fixed: d.stage === 'pick' ? who(d.fixed) : null,
    a: side(d.a, d.wins[0]),
    b: side(d.b, d.wins[1]),
    endsAt: d.endsAt,
    played: d.played,
    // The point is part of the answer: not before the reveal.
    point: g.phase === 'reveal' ? d.point : null,
    winner: d.stage === 'result' ? d.winner : null,
    steal: d.stage === 'result' ? d.steal : 0,
    bets: { a: bets.filter((b) => b === 'a').length, b: bets.filter((b) => b === 'b').length },
    backers: { a: backers('a'), b: backers('b') },
    betBonus: g.doc.settings.duelBetBonus ?? 100,
    stake: g.doc.settings.duelSteal ?? 300,
    watchBonus: g.doc.settings.duelWatchBonus ?? 0,
  };
}

/** The final elimination round for every screen: everyone's lives; at a reveal, what the question cost. */
function survivalInfo(g: LiveGame, ranked: LivePlayer[]): SurvivalInfo | null {
  const s = g.survival;
  if (!s || isOver(g)) return null;
  const who = (id: string | null): DuelPlayer | null => {
    const p = id ? g.players.get(id) : undefined;
    return p ? { playerId: p.id, name: p.name, person: p.person ?? null } : null;
  };
  const reveal = g.phase === 'reveal';
  // The question on screen: the next one to close (at its reveal, the one just closed).
  const number = s.stage === 'play' ? (reveal ? s.played : s.played + 1) : s.played;
  const after = g.doc.settings.survivalSuddenAfter ?? 0;
  return {
    stage: s.stage,
    players: ranked
      .filter((p) => s.start[p.id] !== undefined)
      .map((p) => ({ playerId: p.id, name: p.name, person: p.person ?? null, lives: s.lives[p.id], start: s.start[p.id], outAt: isAlive(g, p.id) ? null : (s.outAt[p.id] ?? null), lost: reveal ? (s.lost[p.id] ?? 0) : 0 })),
    number,
    sudden: after > 0 && number > after,
    suddenAfter: after,
    saved: reveal && s.saved,
    immune: reveal ? who(s.immune) : null,
    ghosts: reveal ? s.ghosts.flatMap((id) => who(id) ?? []) : [],
    winner: s.stage === 'result' ? who(s.winner) : null,
  };
}

function buzzInfo(g: LiveGame): BuzzInfo | null {
  const b = g.phase === 'open' ? g.buzz : null;
  const p = b && g.players.get(b.playerId);
  return b && p ? { playerId: p.id, name: p.name, seat: p.seat, endsAt: b.endsAt, at: b.at, left: b.left } : null;
}

/** The current wager question's bet, as counts only: who bet what stays private. */
function wagerInfo(g: LiveGame): WagerInfo | null {
  const q = currentQuestion(g);
  if (!q || !isWager(q) || !SHOWS_WAGER.has(g.phase)) return null;
  const bets = [...g.players.values()].flatMap((p) => p.bets.get(g.questionIndex) ?? []);
  return {
    points: q.points,
    mode: wagerMode(g),
    shares: [...wagerShares(g)],
    hint: q.hint ?? '',
    endsAt: g.phase === 'wager' ? g.wagerEndsAt : null,
    decided: bets.length,
    allIn: bets.filter((b) => b.share === Math.max(...wagerShares(g)) && b.amount > 0).length,
    won: g.phase === 'reveal' ? bets.filter((b) => (b.delta ?? 0) > 0).length : null,
  };
}

/** Only the awards revealed so far, so phones don't spoil the next one. */
function shownAwards(g: LiveGame): ShownAward[] | null {
  const n = g.phase === 'awards' ? g.awardIndex + 1 : g.phase === 'ended' ? g.awards.length : 0;
  if (!n) return null;
  return g.awards.slice(0, n).map((a) => ({ ...a, winner: g.players.get(a.playerId)?.name ?? '' }));
}

function board(g: LiveGame, ranked: LivePlayer[]): LeaderboardEntry[] {
  return ranked.slice(0, LEADERBOARD_SIZE).map((p, i) => ({
    playerId: p.id,
    name: p.name,
    score: p.score,
    rank: i + 1,
    prevRank: g.prevRanks.get(p.id) ?? null,
    // Net change on the last question: a lost bet can make it negative.
    gained: p.lastResult?.questionIndex === g.questionIndex ? p.lastResult.points + (p.lastResult.wager?.delta ?? 0) : 0,
    streak: p.streak,
  }));
}

export function hostView(g: LiveGame, now: number): HostGameState {
  const ranked = rankings(g);
  const q = currentQuestion(g);
  const revealed = g.reveal !== null && (g.phase === 'reveal' || g.phase === 'leaderboard');
  const question = q && (SHOWS_QUESTION.has(g.phase) || g.phase === 'leaderboard') ? toPublicQuestion(q, revealed) : null;
  return {
    ...publicView(g, now, ranked),
    // The host sees answer options even during the intro.
    question,
    // Under a cover: the picture, for the host's own peek (the presenter never shows it before the reveal).
    peekImage: q && question?.cover && !revealed ? q.image : null,
    leaderboard: g.phase === 'lobby' ? null : board(g, ranked),
    quizId: g.quizId,
    roster: g.doc.settings.roster?.length ? g.doc.settings.roster : null,
    players: (g.phase === 'lobby' ? [...g.players.values()] : ranked).map((p) => ({
      id: p.id,
      name: p.name,
      score: p.score,
      connected: p.connected,
      // While players bet: whether this one has chosen (never how much). A duel's VS: whether they backed someone.
      answered: g.phase === 'wager' ? p.bets.has(g.questionIndex) : g.phase === 'duel' ? !!g.duel?.bets[p.id] || isDuellist(g, p.id) : p.answers.has(g.questionIndex),
      seat: p.seat,
      fraction: g.phase === 'reveal' && p.lastResult?.questionIndex === g.questionIndex && p.lastResult.answered ? p.lastResult.fraction : null,
      bet: g.phase === 'reveal' && p.lastResult?.questionIndex === g.questionIndex && p.lastResult.wager ? p.lastResult.wager.delta : null,
    })),
    liveSummary: q && g.phase === 'open' ? summarizeAnswers(q, answerEntries(g)) : null,
    solution: q ? solutionOf(q) : null,
    maxPlayers: g.maxPlayers,
    reactionsOn: g.reactionsOn,
    buttonless:
      g.phase === 'lobby'
        ? buttonlessQuestions(g).map((i) => ({ question: i, type: g.doc.questions[i].type, prompt: g.doc.questions[i].prompt }))
        : null,
  };
}

export function selfView(g: LiveGame, p: LivePlayer, ranked = rankings(g)): PlayerSelf {
  const q = currentQuestion(g);
  const idx = ranked.indexOf(p);
  const above = idx > 0 ? ranked[idx - 1] : null;
  let optionOrder: string[] | null = null;
  const options = q && (g.phase === 'open' || g.phase === 'reveal') ? toPublicQuestion(q).options : undefined;
  if (options) {
    // Deterministic per player, so a reconnect shows the same order.
    const ids = options.map((o) => o.id);
    optionOrder = g.doc.settings.shuffleOptions ? seededShuffle(ids, `${p.id}:${g.questionIndex}`) : ids;
  }
  const showResult = g.phase === 'reveal' || SHOWS_BOARD.has(g.phase) || g.duel?.stage === 'result';
  const bet = q && isWager(q) && SHOWS_WAGER.has(g.phase) ? p.bets.get(g.questionIndex) : undefined;
  return {
    playerId: p.id,
    questionIndex: g.questionIndex,
    name: p.name,
    score: p.score,
    rank: idx + 1,
    streak: p.streak,
    comeback: p.comeback,
    myAnswer: p.answers.get(g.questionIndex)?.answer ?? null,
    optionOrder,
    bet: bet ? { share: bet.share, amount: bet.amount } : null,
    wagerOffer: g.phase === 'wager' && !bet ? wagerOffer(g, p) : null,
    lastResult: showResult ? p.lastResult : null,
    ahead: above ? { name: above.name, gap: above.score - p.score } : null,
    card: isOver(g) && g.startedAt !== null ? playerCard(g, p) : null,
    duelBet: g.duel?.bets[p.id] ?? null,
  };
}
