// Redaction: the ONLY way game state leaves the server. Players get
// publicView (identical for everyone, no correct answers before REVEAL) and
// their own selfView; the host's control screen gets hostView.
import type { ShownAward } from '../../../shared/awards';
import type { BuzzInfo, DealInfo, DuelInfo, DuelPlayer, HostGameState, JourneyInfo, LeaderboardEntry, PlayerSelf, PublicGameState, SurvivalInfo, WagerInfo } from '../../../shared/protocol';
import { isPlayed, isWager, seededShuffle, solutionOf, summarizeAnswers, toPublicQuestion } from '../../../shared/questionTypes';
import { playerCard } from './awards';
import { answerEntries, answeredCount, buttonlessQuestions, currentQuestion, ghostRun, introMs, duelEligible, isAlive, isDuellist, isOver, normalCount, restMarks, survivalReady, questionSeed, rankings, reactionsAllowed, twoDeals, wagerMode, wagerOffer, wagerShares, type LiveGame, type LivePlayer } from './engine';

/** Everyone at a dinner-sized game (the lunch: 15). */
const LEADERBOARD_SIZE = 16;
const SHOWS_QUESTION = new Set(['intro', 'open', 'reveal']);
const SHOWS_BOARD = new Set(['leaderboard', 'map', 'podium', 'awards', 'ended']);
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
    readMs: introMs(g),
    reading: g.phase === 'intro' && !!currentQuestion(g)?.voice,
    openedAt: g.openedAt,
    closesAt: g.closesAt,
    // Only once it's open: knowing the rain during the intro would be a head start.
    playSeed: q && g.phase === 'open' && isPlayed(q.type) ? questionSeed(g) : null,
    buzz: buzzInfo(g),
    reveal: g.phase === 'reveal' ? g.reveal : null,
    interrupted: !!g.interrupt?.on,
    film: g.phase === 'lobby' && g.filmUntil !== null && now < g.filmUntil,
    leaderboard: SHOWS_BOARD.has(g.phase) || (g.phase === 'rest' && isOver(g)) ? board(g, ranked) : null,
    reactions: reactionsAllowed(g),
    wager: wagerInfo(g),
    awards: shownAwards(g),
    awardIndex: g.awardIndex,
    awardCount: g.awards.length,
    duel: duelInfo(g),
    survival: survivalInfo(g, ranked),
    // In the lobby too (its questions are only set apart at the start): the big screen explains the rules there.
    survivalLives: (survivalReady(g) && g.deals?.number !== 2) || (g.phase === 'lobby' && !!g.doc.settings.survivalLives?.length && g.doc.questions.some((q) => q.survival)) ? ((g.phase !== 'lobby' && !g.deals && twoDeals(g) ? g.doc.settings.phaseLives : g.doc.settings.survivalLives) ?? null) : null,
    deal: dealInfo(g),
    rest: g.phase === 'rest' && g.restEndsAt !== null ? { number: g.rests, kind: g.restKind ?? 'break', endsAt: g.restEndsAt } : null,
    journey: journeyInfo(g),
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

function dealInfo(g: LiveGame): DealInfo | null {
  if (g.phase !== 'deal' || !g.deals) return null;
  return {
    number: g.deals.number,
    rows: g.deals.rows.flatMap((r) => {
      const p = g.players.get(r.playerId);
      return p ? [{ ...r, name: p.name, person: p.person ?? null }] : [];
    }),
  };
}

/** Where a game with two deals of lives is, and what comes next. */
function journeyInfo(g: LiveGame): JourneyInfo | null {
  if (g.phase === 'lobby' || isOver(g) || !twoDeals(g)) return null;
  const s = g.doc.settings;
  const first = (s.finalFrom ?? 1) - 1; // index of the final phase's first question
  const normal = (from: number, to: number) => normalCount(g, from, to);
  const totals: [number, number] = [normal(0, first), normal(first, g.doc.questions.length)];
  const phase = g.survival || g.deals?.number === 2 ? 3 : g.deals ? 2 : 1;
  const q = currentQuestion(g);
  const playing = !!q && !q.duel && !q.survival && ['wager', 'intro', 'open'].includes(g.phase);
  const closed = phase === 3 ? 0 : normal(phase === 1 ? 0 : first, g.questionIndex + 1) - (playing ? 1 : 0);
  const every = s.duelEvery ?? 0;
  const marks = (total: number) => (every ? Array.from({ length: Math.floor(total / every) }, (_, k) => (k + 1) * every) : []);
  const left = every - g.sinceDuel;
  const rests = restMarks(g, totals[0]);
  const rest = phase === 1 ? rests[g.rests] : undefined;
  return {
    phase,
    closed,
    number: Math.min(closed + (g.phase === 'reveal' && !!q && !q.duel && !q.survival ? 0 : 1), totals[phase === 1 ? 0 : 1]),
    totals,
    // After a phase's last question it's the lives, never a duel.
    duels: [marks(totals[0] - 1), marks(totals[1] - 1)],
    // One right after the first deal opens the second phase.
    rests: [rests.filter((n) => n < totals[0]), rests.filter((n) => n >= totals[0]).map(() => 0)],
    restFinal: !!g.doc.settings.restFinal,
    ending: g.cut === phase,
    nextRest: phase === 2 && g.doc.settings.restFinal ? Math.max(0, totals[1] - closed) : rest === undefined ? null : Math.max(0, rest - closed),
    nextDuel: phase !== 3 && every && g.duelPool.length && !g.duel && closed + left <= totals[phase - 1] - 1 ? left : null,
    lives: (phase === 1 ? s.phaseLives : phase === 2 ? s.survivalLives : null) ?? null,
    comeback: g.deals ? g.deals.last.length : Math.min(s.comebackLast ?? 0, Math.floor(g.players.size / 3)),
    steal: s.duelSteal ?? 300,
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
      .map((p) => ({ playerId: p.id, name: p.name, person: p.person ?? null, lives: s.lives[p.id], start: s.start[p.id], outAt: isAlive(g, p.id) ? null : (s.outAt[p.id] ?? null), lost: reveal ? (s.lost[p.id] ?? 0) : 0, run: ghostRun(g, p.id), back: reveal && s.back.includes(p.id) })),
    number,
    sudden: after > 0 && number > after,
    suddenAfter: after,
    suddenNext: reveal && after > 0 && s.played === after && ranked.filter((p) => isAlive(g, p.id)).length > 1 && g.survivalPool.length > 0,
    reviveRun: g.doc.settings.survivalReviveRun ?? 0,
    reviveUntil: g.doc.settings.survivalReviveUntil ?? 0,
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
    voice: (g.phase === 'intro' && q?.voice) || null,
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
