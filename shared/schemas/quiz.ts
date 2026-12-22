import { z } from 'zod';
import { questionSchema } from '../questionTypes';

export const MAX_QUESTIONS = 100;

export const quizSettingsSchema = z.object({
  /** 0–1. See shared/scoring.ts. */
  speedWeight: z.number().min(0).max(1),
  /** +10% of a question's points per consecutive correct answer, capped at +50%. */
  streakBonus: z.boolean(),
  /** +25% of a question's points for players below the median score when it opens (from question 2). */
  comebackBonus: z.boolean().default(false),
  /** Seconds the question is shown before options unlock (reading isn't timed). */
  readSeconds: z.number().int().min(0).max(10),
  /** Move on from reveal/leaderboard without the host pressing Next. */
  autoAdvance: z.boolean(),
  /** Shuffle option order per player (colour/shape stay with the option). */
  shuffleOptions: z.boolean(),
  /** Refuse new players once the game has started. */
  lockLobbyOnStart: z.boolean(),
  /** Show the leaderboard after every N questions. */
  leaderboardEvery: z.number().int().min(1).max(10),
  /**
   * How wager questions bet: `share` = a % of your score (0/25/50/100);
   * `ladder` = up to 1×/2×/3× the question's points by place (podium /
   * middle / last 3), never more than half your score (shared/scoring.ts).
   */
  wagerMode: z.enum(['share', 'ladder']).default('share'),
  /**
   * The final phase: from this question number (1 = the first) wager
   * questions bet a % of your score (FINAL_SHARES: 0 / 25 / 50 %) whatever
   * `wagerMode` says. 0 = no final phase.
   */
  finalFrom: z.number().int().min(0).max(MAX_QUESTIONS).default(0),
  /** Points every player starts with (and joins with). */
  startScore: z.number().int().min(0).max(100_000).default(0),
  /**
   * The guest list. When set, players join by picking their own name from it
   * (each name once), so a question can be about one of them (`subject`).
   */
  roster: z.array(z.string().trim().min(1).max(20)).max(100).default([]),
  /**
   * When nobody else gets a question about a player fully right, that player
   * wins this many points per player who answered wrong ("fooled").
   */
  subjectBonus: z.number().int().min(0).max(10_000).default(100),
  /** The most that bonus can come to on one question (0 = no limit): one obscure fact shouldn't decide the game. */
  subjectBonusCap: z.number().int().min(0).max(100_000).default(0),
  /** They win it for each player fooled whatever the others do (off: only when nobody gets it right, which hardly happens in a big group). */
  subjectAlways: z.boolean().optional(),
  /**
   * Nobody's score drops below this: a lost bet, a wrong buzz or being the
   * room's "most likely" only take what's above it. Gains are unaffected.
   */
  scoreFloor: z.number().int().min(0).max(100_000).default(0),
  /**
   * Duels: after every this many questions, the leader picks two players for a 1 v 1, best of 3, on the
   * questions marked `duel` (kept apart from the rest, never about either duellist). 0 = no duels.
   */
  duelEvery: z.number().int().min(0).max(20).default(0),
  /** The duel's winner takes this many points from the loser (never below `scoreFloor`). */
  duelSteal: z.number().int().min(0).max(100_000).default(300),
  /** Who backed the duel's winner wins this many points. */
  duelBetBonus: z.number().int().min(0).max(10_000).default(100),
  /**
   * The others answer a duel's questions too (it counts for nothing in the duel) and win this many
   * points when right. 0 = only the two answer.
   */
  duelWatchBonus: z.number().int().min(0).max(10_000).default(0),
  /**
   * The final elimination round ("last one standing"): after the last question, every player gets
   * lives by their place (this list's first number for 1st, …; past its end, its last number) and
   * plays the questions marked `survival` until one is left: a wrong answer (or none) costs a life.
   * The order they fall in is the final ranking. Empty = no such round.
   */
  survivalLives: z.array(z.number().int().min(1).max(9)).max(100).default([]),
  /**
   * Two deals of lives: with a final phase (`finalFrom`) and that round, these go out by place when the first
   * phase ends; everyone then starts the final phase level (`startScore`), and at its end `survivalLives` adds
   * to them. Empty: one deal, at the end.
   */
  phaseLives: z.array(z.number().int().min(1).max(9)).max(100).default([]),
  /** With two deals: a break nobody can skip after each of these % of the first phase (100 = after its deal). */
  restAt: z.array(z.number().int().min(1).max(100)).max(5).default([]),
  /** With two deals: one more break, between the second deal and the last-one-standing round. */
  restFinal: z.boolean().default(false),
  /** A last one after the awards: thanks for playing (names the winner and the last). */
  restThanks: z.boolean().default(false),
  /** Second deal: one more life for the last this-many of the first phase who then place above the table's last step (0: none). */
  comebackLast: z.number().int().min(0).max(100).default(0),
  /** From the question after this many, a wrong answer costs every life left (sudden death). 0 = never. */
  survivalSuddenAfter: z.number().int().min(0).max(100).default(20),
  /** Those out come back with one life, once, after this many right answers in a row as a ghost (0 = never)… */
  survivalReviveRun: z.number().int().min(0).max(20).default(0),
  /** …up to this question of the round. */
  survivalReviveUntil: z.number().int().min(0).max(100).default(10),
  /** Drawn avatars for the guest list: `<data dir>/avatars/<name>.json` on the server (kept out of the repo). */
  avatarPack: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),
});
export type QuizSettings = z.infer<typeof quizSettingsSchema>;

export const DEFAULT_SETTINGS: QuizSettings = {
  speedWeight: 0.5,
  streakBonus: false,
  comebackBonus: false,
  readSeconds: 3,
  autoAdvance: false,
  shuffleOptions: true,
  lockLobbyOnStart: false,
  leaderboardEvery: 1,
  wagerMode: 'share',
  startScore: 0,
  finalFrom: 0,
  roster: [],
  subjectBonus: 100,
  subjectBonusCap: 0,
  scoreFloor: 0,
  duelEvery: 0,
  duelSteal: 300,
  duelBetBonus: 100,
  duelWatchBonus: 0,
  survivalLives: [],
  phaseLives: [],
  comebackLast: 0,
  restAt: [],
  restFinal: false,
  restThanks: false,
  survivalSuddenAfter: 20,
  survivalReviveRun: 0,
  survivalReviveUntil: 10,
};

/**
 * The editable quiz document. Draft-tolerant (empty title/prompt allowed) so
 * autosave never fights the host mid-typing; playability is checked with
 * playIssues() per question.
 */
export const quizDocSchema = z.object({
  title: z.string().trim().max(120),
  description: z.string().trim().max(500),
  language: z.enum(['en', 'es']),
  settings: quizSettingsSchema,
  questions: z
    .array(questionSchema)
    .max(MAX_QUESTIONS)
    .refine((qs) => new Set(qs.map((q) => q.id)).size === qs.length, 'duplicate question ids'),
});
export type QuizDoc = z.infer<typeof quizDocSchema>;

export const saveQuizSchema = z.object({
  doc: quizDocSchema,
  /** Revision the client last saw; a mismatch means another tab/device saved first. */
  revision: z.number().int().min(0),
});

export const quizVisibilitySchema = z.object({ visibility: z.enum(['public', 'private']) });

export const createQuizSchema = z.object({
  title: z.string().trim().max(120).optional(),
  language: z.enum(['en', 'es']).optional(),
});

/** JSON export/import envelope. */
export const EXPORT_FORMAT = 'daerosquiz';
export const quizExportSchema = z.object({
  format: z.literal(EXPORT_FORMAT),
  version: z.literal(1),
  quiz: quizDocSchema,
});
export type QuizExport = z.infer<typeof quizExportSchema>;
