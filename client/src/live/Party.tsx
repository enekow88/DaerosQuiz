import type { CSSProperties, ReactNode } from 'react';
import { likelyTop, type PublicQuestion } from '../../../shared/questionTypes';
import { fooledMany, type HostGameState, type PublicGameState } from '../../../shared/protocol';
import { useContext, useEffect, useState } from 'react';
import { useT } from '../i18n';
import { OPTION_SHAPES } from '../questionTypes';
import { Crowd, revealState } from './Arcade';
import { AvatarFace, AvatarFigure, AvatarsReady, hasAvatar } from './Avatar';
import { PIT, pitBackAt } from './broadcast';
import { choicesOf, Countdown, QuestionCountdown } from './components';
import { DuelPoint, DuelScore } from './Duel';
import { Where } from './Journey';
import { AnswerBoard, useLabels, useNum } from './types';
import { FooledBanner, WagerBadge } from './Wager';

// The lunch game's questions on the big screen (and their heading on the phones).
// One thing at a time, always in the same place (docs/ux-questions.md): the strip
// says which kind of question it is; then who it's about; then the question alone.
// At the reveal the answer has the middle of the screen to itself.

export type Kind = 'trola' | 'who' | 'likely' | 'number' | 'pick';
const ICONS: Record<Kind, string> = { trola: '🤥', who: '🕵️', likely: '👉', number: '🔢', pick: '☝️' };

export interface Parts {
  kind: Kind;
  /** Who it's about, only when the question itself says so (never the secret subject of a "Who…?"). */
  who: string | null;
  text: string;
}

/** "¿Verdad o trola? Ana: Le puso una multa" → its kind, "Ana" and the claim. Null: not a question of this game's kinds. */
export function partsOf(q: PublicQuestion, known: (name: string) => boolean): Parts | null {
  if (q.image || !q.prompt) return null;
  let text = q.prompt.trim();
  let kind: Kind;
  if (q.type === 'true_false') kind = 'trola';
  else if (q.type === 'likely') kind = 'likely';
  else if (q.type === 'number') kind = 'number';
  else if (q.type === 'single' && q.options?.length && q.options.every((o) => !o.image)) kind = q.options.every((o) => known(o.text)) ? 'who' : 'pick';
  else return null;
  if (kind === 'trola') text = text.replace(/^¿Verdad o trola\?\s*/i, '');
  const m = /^([^:¿?¡!]{2,30}):\s*(.+)$/s.exec(text);
  const who = m && known(m[1].trim()) ? m[1].trim() : null;
  if (who) text = m![2].trim();
  return { kind, who, text };
}

export function useParts(q: PublicQuestion | null | undefined): Parts | null {
  const ready = useContext(AvatarsReady);
  return ready && q ? partsOf(q, (n) => hasAvatar(ready, n)) : null;
}

function KindChip({ kind }: { kind: Kind }) {
  const t = useT();
  return (
    <span className={`kind kind-${kind}`}>
      <i aria-hidden="true">{ICONS[kind]}</i> {t(`kind_${kind}`)}
    </span>
  );
}

const faceSize = (vh: number) => Math.round((window.innerHeight * vh) / 100);

/** The question's heading on a phone: kind, who, question. */
export function PartyHeading({ p, where }: { p: Parts; where: ReactNode }) {
  return (
    <div className="live-question party-heading">
      <div className="party-top">
        <KindChip kind={p.kind} />
        <span className="hint">{where}</span>
      </div>
      {p.who && (
        <p className="party-who">
          <AvatarFace who={p.who} px={34} /> {p.who}
        </p>
      )}
      <h2 className="live-prompt">{p.text}</h2>
    </div>
  );
}

/** Along the top, the same on every question: its kind, what's special about it, and where we are. */
export function PartyStrip({ g, p }: { g: HostGameState; p: Parts }) {
  const t = useT();
  const s = g.survival;
  const last = !s && !g.duel && g.questionIndex === g.questionCount - 1;
  // How many are left changes once the pit has shown who fell, not before.
  const [told, setTold] = useState(-1);
  const falls = s && g.phase === 'reveal' ? pitBackAt(s.players.filter((x) => x.lost > 0).length) + s.players.filter((x) => x.back).length * PIT.back : 0;
  useEffect(() => {
    if (!falls) return;
    const id = window.setTimeout(() => setTold(g.questionIndex), falls);
    return () => clearTimeout(id);
  }, [falls, g.questionIndex]);
  const after = !falls || told === g.questionIndex;
  const left = s?.players.filter((x) => (after ? x.outAt === null : (x.outAt === null && !x.back) || (x.outAt !== null && x.lost > 0))).length ?? 0;
  return (
    <div className="party-strip">
      <span className="party-left">
        <KindChip kind={p.kind} />
        {g.wager && <span className="kind-tag">🎲 {t('arcade_wager')}</span>}
        {last && <span className="kind-tag">{t('arcade_last')}</span>}
        {s?.sudden && <span className="kind-tag">☠️ {t('survival_sudden')}</span>}
      </span>
      {g.duel && <DuelScore d={g.duel} />}
      <span className="party-where">
        {s ? <>{t('survival_question_n', { n: s.number })} · ❤️ {t('survival_left', { n: left })}</> : g.duel ? null : g.journey ? <Where j={g.journey} /> : t('question_x_of_y', { x: g.questionIndex + 1, y: g.questionCount })}
      </span>
    </div>
  );
}

function Who({ name, vh }: { name: string; vh: number }) {
  return (
    <p className="party-who">
      <AvatarFace who={name} px={faceSize(vh)} /> {name}
    </p>
  );
}

/** While it's read and answered: who, the question, the clock and the answers. */
export function PartyAsk({ g, p }: { g: HostGameState; p: Parts }) {
  const t = useT();
  const q = g.question!;
  return (
    <>
      {p.who && <Who name={p.who} vh={9} />}
      <h2 className="live-prompt">{p.text}</h2>
      {g.phase === 'intro' && g.introEndsAt && (g.reading ? <p className="reading">🎙️ {t('reading_aloud')}</p> : <Countdown endsAt={g.introEndsAt} totalMs={g.readMs} pausedAt={g.pausedAt} />)}
      <QuestionCountdown g={g} />
      {g.phase === 'open' && (p.kind === 'likely' || p.kind === 'number' ? <p className="party-do">📱 {t(`party_do_${p.kind}`)}</p> : <AnswerBoard q={q} reveal={null} peek={null} variant="present" />)}
      {/* Who's answered is on their faces; over the lava there are none. */}
      {g.phase === 'open' && g.survival && <p className="present-answered">{t('live_answered_count', { n: g.answeredCount, total: g.playerCount })}</p>}
      {!g.survival && <Crowd g={g} />}
    </>
  );
}

/** Who a revealed question turned out to be about, if they've an avatar to show (a tie of three: nobody in particular). */
export function aboutOf(g: PublicGameState, p: Parts, known: (n: string) => boolean): string[] {
  const r = g.reveal;
  if (!r) return [];
  let names: string[] = p.who ? [p.who] : [];
  if (p.kind === 'likely') names = r.shamed?.names ?? (r.summary.kind === 'choice' ? likelyTop(r.summary.counts) : []).map((k) => textOf(g, k));
  if (p.kind === 'who' && r.solution.kind === 'choice') names = r.solution.correct.map((k) => textOf(g, k));
  names = names.filter(known);
  return names.length > 2 ? [] : names;
}
/** Names need no words from the language. */
const NO_LABELS = { trueLabel: '', falseLabel: '' };
const textOf = (g: PublicGameState, key: string): string => choicesOf(g.question!, NO_LABELS).find((c) => c.key === key)?.text ?? '';

interface Hero {
  label: string;
  text: string;
  /** The answer's colour and shape on the phones. */
  opt: number | null;
  faces: string[];
  /** Everything else, small: the other answers and their votes, or the closest guesses. */
  rest: { key: string; mark: string; opt?: number; text: string; n: string }[];
  sub: string | null;
  /** What `rest` is, when it isn't plain to see. */
  lead?: string | null;
}

function useHero(g: PublicGameState, p: Parts): Hero | null {
  const t = useT();
  const labels = useLabels();
  const fmt = useNum(g.question!);
  // (Beside the answer, which says the unit already.)
  const { number } = g.question!;
  const num = useNum({ ...g.question!, number: number && { ...number, unit: '' } });
  const q = g.question!;
  const r = g.reveal;
  if (!r) return null;
  if (p.kind === 'number') {
    if (r.solution.kind !== 'number') return null;
    const closest = r.summary.kind === 'number' ? r.summary.closest : [];
    return { label: t('party_answer'), text: fmt(r.solution.value), opt: null, faces: [], sub: null, lead: closest.length ? t('party_closest') : null, rest: closest.map((c, i) => ({ key: String(i), mark: ['🥇', '🥈', '🥉'][i], text: c.name || '—', n: num(c.value) })) };
  }
  if (r.summary.kind !== 'choice') return null;
  const counts = r.summary.counts;
  const all = choicesOf(q, labels);
  const votes = (k: string) => counts[k] ?? 0;
  if (p.kind === 'likely') {
    const top = likelyTop(counts);
    const names = all.filter((c) => top.includes(c.key)).map((c) => c.text);
    const others = all.filter((c) => !top.includes(c.key) && votes(c.key) > 0).sort((a, b) => votes(b.key) - votes(a.key)).slice(0, 3);
    const n = top.length ? votes(top[0]) : 0;
    return {
      label: t('party_most_voted'), text: names.join(' · ') || '—', opt: null, faces: names.slice(0, 2),
      sub: r.shamed && r.shamed.points > 0 ? t('party_votes_cost', { n, points: r.shamed.points }) : t('party_votes', { n }),
      rest: others.map((c) => ({ key: c.key, mark: '', text: c.text, n: String(votes(c.key)) })),
    };
  }
  const correct = r.solution.kind === 'choice' ? r.solution.correct : [];
  const right = all.filter((c) => correct.includes(c.key));
  if (!right.length) return null;
  return {
    label: t('party_answer'), text: right.map((c) => c.text).join(' · '), opt: right[0].colorIndex, faces: p.kind === 'who' ? right.map((c) => c.text) : [],
    // A lie: what really happened, which is the joke. (How many got it is on their faces.)
    sub: r.explanation && p.kind === 'trola' ? r.explanation : t('party_right_n', { n: right.reduce((s, c) => s + votes(c.key), 0), total: r.answered }),
    rest: all.filter((c) => !correct.includes(c.key)).map((c) => ({ key: c.key, mark: OPTION_SHAPES[c.colorIndex], opt: c.colorIndex, text: c.text, n: String(votes(c.key)) })),
  };
}

/** The reveal: the answer in the middle, the question small above it, the rest summed up below. */
export function PartyReveal({ g, p, about }: { g: HostGameState; p: Parts; about: string[] }) {
  const h = useHero(g, p);
  if (!h) return null;
  // Whoever it was about, full size beside the answer: seen from the back of the room. (Then not in the box too.)
  const faces = h.faces.filter((n) => !about.includes(n));
  const star = (n: string) => {
    const player = g.players.find((x) => x.name === n);
    // (Fooling only a few isn't worth a face.)
    const did = player && ((g.reveal?.fooled?.name === n && fooledMany(g.reveal.fooled)) || g.reveal?.shamed?.names.includes(n));
    return <AvatarFigure who={n} state={did ? revealState(g, player) : 'espera'} />;
  };
  // One thing happened because of it, no more: the duel's point, else who fooled the room, else the bets.
  const line = g.duel ? <DuelPoint d={g.duel} /> : g.reveal?.fooled ? <FooledBanner f={g.reveal.fooled} /> : g.wager ? <WagerBadge w={g.wager} /> : null;
  return (
    <div className={`party-reveal ${g.survival ? 'over-pit' : ''} ${about.length ? 'with-star' : ''}`}>
      {about.map((n, i) => (
        <div key={n} className={`party-star ${i ? 'right' : ''}`} aria-hidden="true">
          {star(n)}
        </div>
      ))}
      <p className="party-asked" style={{ '--len': p.text.length + (p.who?.length ?? 0) } as CSSProperties}>
        {p.who && <b>{p.who}: </b>}
        {p.text}
      </p>
      {/* Always the same green box: that's where the answer is. Its shape and colour on the phones go inside. */}
      <div className="party-hero">
        <span className="party-label">✓ {h.label}</span>
        <div className="party-answer" style={{ '--len': Math.max(6, h.text.length + faces.length * 4) } as CSSProperties}>
          {faces.map((n) => (
            <AvatarFace key={n} who={n} px={faceSize(13)} />
          ))}
          {h.opt !== null && <span className={`party-shape opt-${h.opt}`} aria-hidden="true">{OPTION_SHAPES[h.opt]}</span>}
          <b>{h.text}</b>
        </div>
        {h.sub && <span className="party-sub">{h.sub}</span>}
      </div>
      <ul className="party-rest">
        {h.lead && <li className="lead">{h.lead}:</li>}
        {h.rest.map((c) => (
          <li key={c.key} className={`${c.opt !== undefined ? `opt-${c.opt}` : ''} ${c.text.length < 16 ? 'whole' : ''}`}>
            {/* A long one is cut short, never its votes. */}
            <span>
              {c.mark} {c.text}
            </span>
            <b>{c.n}</b>
          </li>
        ))}
      </ul>
      <div className="party-line">{line}</div>
    </div>
  );
}
