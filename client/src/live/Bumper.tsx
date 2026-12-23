import { useEffect } from 'react';
import type { HostGameState } from '../../../shared/protocol';
import { useT, type Translate } from '../i18n';
import { BUMPER_MS } from './broadcast';

/**
 * The lunch game's bumper: a new question comes in full screen for a moment ("QUESTION 7 · of 17", its kind), with a
 * stinger, before the question itself, so that the room notices the change (broadcast.ts#showsBumper says when).
 * Its kind only (a vote, a number, true or false), never what it's about. Gone after BUMPER_MS whatever the motion
 * settings (with reduced motion it just shows and goes).
 */
export type BumperKind = 'normal' | 'likely' | 'number' | 'true_false' | 'duel' | 'lava' | 'wager';

/** What the screen is about now: the background's colour and the bumper's (Present: `kind-…`). */
export function kindOf(g: HostGameState): BumperKind | null {
  if (!['wager', 'intro', 'open', 'reveal'].includes(g.phase)) return null;
  if (g.survival) return 'lava';
  if (g.duel?.stage === 'play') return 'duel';
  if (g.phase === 'wager') return 'wager';
  const t = g.question?.type;
  return t === 'likely' || t === 'number' || t === 'true_false' ? t : 'normal';
}

function words(t: Translate, g: HostGameState, kind: BumperKind): { top: string | null; big: string; sub: string | null; tag: string | null } {
  const j = g.journey;
  const last = g.questionIndex === g.questionCount - 1 && !g.survival;
  if (kind === 'lava' && g.survival)
    return { top: t('journey_lava'), big: t('survival_round', { n: g.survival.number }), sub: null, tag: g.survival.sudden ? t('survival_sudden') : null };
  if (kind === 'duel' && g.duel) return { top: j ? t('journey_phase', { n: j.phase }) : null, big: t('arcade_duel', { n: g.duel.number }), sub: null, tag: null };
  const n = j ? j.number : g.questionIndex + 1;
  const of = j && j.phase !== 3 ? j.totals[j.phase - 1] : g.questionCount;
  const tag = kind === 'wager' ? t('arcade_wager') : kind !== 'normal' ? t(`bumper_${kind}`) : last ? t('arcade_last') : null;
  return { top: j ? t('journey_phase', { n: j.phase }) : null, big: t('arcade_round', { n }), sub: t('bumper_of', { n: of }), tag };
}

export function Bumper({ g, onDone }: { g: HostGameState; onDone: () => void }) {
  const t = useT();
  useEffect(() => {
    const id = window.setTimeout(onDone, BUMPER_MS);
    return () => clearTimeout(id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const kind = kindOf(g) ?? 'normal';
  const w = words(t, g, kind);
  return (
    <div className={`bumper bumper-${kind}`} aria-hidden="true" style={{ ['--bumper-ms' as string]: `${BUMPER_MS}ms` }}>
      <div className="bumper-text">
        {w.top && <p className="bumper-top">{w.top}</p>}
        <p className="bumper-big">{w.big}</p>
        {w.sub && <p className="bumper-sub">{w.sub}</p>}
        {w.tag && <p className="bumper-tag">{w.tag}</p>}
      </div>
    </div>
  );
}
