// Pure scoring (PLAN.md §4). Used by the live engine and by the editor's
// "what would this answer score?" hints, so both always agree.

export interface ScoreInput {
  /** Question points (0 = unscored). */
  points: number;
  timeLimitSec: number;
  speedBonus: boolean;
  /** Quiz setting in [0, 1]: 0 = speed ignored, 0.5 = last-second answer earns half, 1 = speed is everything. */
  speedWeight: number;
  /** From grade(): 1 correct, 0 wrong, in between for partial multi-select. */
  fraction: number;
  /** Server-measured response time (after latency compensation). */
  responseMs: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Wager questions: the shares of their score a player can bet, in %. */
export const WAGER_SHARES = [0, 25, 50, 100] as const;

/**
 * What a bet of `share`% stakes. A player with fewer points than the
 * question is worth may bet that much anyway ("house money").
 */
export function wagerStake(score: number, points: number, share: number): number {
  return Math.round((Math.max(score, points) * share) / 100);
}

/** The final phase's buttons: a % of your score, at most half (so nobody is wiped out). */
export const FINAL_SHARES = [0, 25, 50] as const;

/**
 * The final phase's biggest bet, in question-points: a % of a growing score
 * would compound (×1.5 per right answer → millions in 20 questions) and wipe
 * out everything the first phase decided.
 */
export const FINAL_MAX_TIMES = 5;

/** What a final-phase bet of `share`% stakes: like `wagerStake`, never more than FINAL_MAX_TIMES × the points. */
export function finalStake(score: number, points: number, share: number): number {
  return Math.min(wagerStake(score, points, share), points * FINAL_MAX_TIMES);
}

/** Ladder wagers: the buttons, as % of the player's cap (nothing / half / the lot). */
export const LADDER_SHARES = [0, 50, 100] as const;

export type WagerZone = 'podium' | 'middle' | 'bottom';

/** How many question-points each zone may bet. */
export const LADDER_TIMES: Record<WagerZone, number> = { podium: 1, middle: 2, bottom: 3 };

/**
 * Where a player stands for a ladder wager: places 1–3 are the podium, the last
 * three are the bottom, the rest the middle. Ties share the better place (so
 * at the start, all tied, everyone is on the podium).
 */
export function wagerZone(score: number, allScores: readonly number[]): WagerZone {
  const place = 1 + allScores.filter((s) => s > score).length;
  if (place <= 3) return 'podium';
  const below = allScores.filter((s) => s < score).length;
  return below < 3 ? 'bottom' : 'middle';
}

/**
 * The most a player may bet on a ladder wager: 1×/2×/3× the question's points
 * by zone, but never more than half their score, so a lost bet can't wipe
 * anyone out. Whatever the score, they may always bet the question's points.
 */
export function ladderCap(score: number, points: number, zone: WagerZone): number {
  return Math.min(points * LADDER_TIMES[zone], Math.max(Math.floor(score / 2), points));
}

/** What a ladder bet of `share`% of the cap stakes. */
export function ladderStake(cap: number, share: number): number {
  return Math.round((cap * share) / 100);
}

export function scoreAnswer(s: ScoreInput): number {
  if (s.points <= 0 || s.fraction <= 0) return 0;
  const used = clamp(s.responseMs / (s.timeLimitSec * 1000), 0, 1);
  const speedMult = s.speedBonus ? 1 - clamp(s.speedWeight, 0, 1) * used : 1;
  return Math.round(s.points * clamp(s.fraction, 0, 1) * speedMult);
}
