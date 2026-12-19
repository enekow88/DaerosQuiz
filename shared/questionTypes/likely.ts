import { z } from 'zod';
import type { ChoiceSummary } from './choice';
import { baseFields, commonIssues, emptyOptionIssues, itemId, optionSchema, publicBase, publicOptions, type AnswerEntry, type PlayIssue, type PublicQuestion } from './common';

// Most likely to…: "Who is most likely to cry at a stranger's wedding?". The
// options are people (usually the whole guest list). No right answer: when the
// question closes, everyone who voted for the most-voted person gets full
// points (ties: any of the top ones), the rest nothing (`close`). The most
// voted person loses `shame` points (`shame`, applied by the engine to the
// player whose roster name is that option's text).
// Answer = the chosen option id.

/** A whole guest list fits (more than the usual 6 answer tiles). */
export const LIKELY_MAX_OPTIONS = 30;

export const likelySchema = z.object({
  ...baseFields,
  type: z.literal('likely'),
  options: z.array(optionSchema).min(2).max(LIKELY_MAX_OPTIONS),
  /** Points the most voted person loses. */
  shame: z.number().int().min(0).max(2000),
});
export type LikelyQuestion = z.infer<typeof likelySchema>;

export interface LikelySolution {
  kind: 'likely';
}

/** The most-voted options (ties: all of them); none if nobody voted. */
export function likelyTop(counts: Record<string, number>): string[] {
  const most = Math.max(0, ...Object.values(counts));
  return most > 0 ? Object.keys(counts).filter((k) => counts[k] === most) : [];
}

function countVotes(answers: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const a of answers) counts[a] = (counts[a] ?? 0) + 1;
  return counts;
}

export const likelyType = {
  type: 'likely' as const,
  schemaVersion: 1,
  schema: likelySchema,
  answerSchema: itemId,
  /** A vote, not a race: no speed bonus. */
  untimed: true as const,
  playIssues: (q: LikelyQuestion): PlayIssue[] => [...commonIssues(q), ...emptyOptionIssues(q.options)],
  accept: (q: LikelyQuestion, a: string): string | null => (q.options.some((o) => o.id === a) ? a : null),
  /** Unknown until everyone has voted (see `close`). */
  grade: (): number => 0,
  close(_q: LikelyQuestion, answers: string[]) {
    const top = likelyTop(countVotes(answers));
    return answers.map((a) => ({ answer: a, fraction: top.includes(a) ? 1 : 0 }));
  },
  /** Who the room voted for most (option texts = roster names) and what it costs them. */
  shame(q: LikelyQuestion, answers: string[]) {
    const counts = countVotes(answers);
    const top = likelyTop(counts);
    if (!top.length || q.shame <= 0) return null;
    const names = q.options.filter((o) => top.includes(o.id)).map((o) => o.text.trim());
    return { names, votes: counts[top[0]], points: q.shame };
  },
  toPublic: (q: LikelyQuestion): PublicQuestion => ({ ...publicBase(q), options: publicOptions(q.options) }),
  solution: (): LikelySolution => ({ kind: 'likely' }),
  summarize(q: LikelyQuestion, entries: AnswerEntry<string>[]): ChoiceSummary {
    const counts: Record<string, number> = Object.fromEntries(q.options.map((o) => [o.id, 0]));
    for (const e of entries) counts[e.answer] = (counts[e.answer] ?? 0) + 1;
    return { kind: 'choice', counts };
  },
  describe: (q: LikelyQuestion, a: string) => q.options.find((o) => o.id === a)?.text || a,
  pickedKeys: (a: string) => [a],
  mapImages: (q: LikelyQuestion, f: (ref: string | null) => string | null): LikelyQuestion => ({ ...q, options: q.options.map((o) => ({ ...o, image: f(o.image) })) }),
};
