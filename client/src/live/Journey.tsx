import type { CSSProperties } from 'react';
import type { DealInfo, DealRow, JourneyInfo, PlayerSelf, PublicGameState } from '../../../shared/protocol';
import { useT, type Translate } from '../i18n';
import { AvatarFace } from './Avatar';

// A game with two deals of lives: where it is and what's coming (the map between questions, a strip over each
// question) and the lives being dealt. Read from across a room: few things, big, one line per fact.

const hearts = (n: number, h = '❤️') => h.repeat(n);

/** A table of lives as its steps: [{from: 1, to: 1, n: 3}, {from: 2, to: 5, n: 2}, {from: 6, to: null, n: 1}]. */
export function tiersOf(table: number[]): { from: number; to: number | null; n: number }[] {
  const out: { from: number; to: number | null; n: number }[] = [];
  table.forEach((n, i) => {
    const last = out[out.length - 1];
    if (last && last.n === n) last.to = i + 1;
    else out.push({ from: i + 1, to: i + 1, n });
  });
  if (out.length) out[out.length - 1].to = null;
  return out;
}
const tierName = (t: Translate, x: { from: number; to: number | null }) =>
  x.to === null ? t('journey_rest') : x.from === 1 && x.to === 1 ? t('journey_champion') : x.from === x.to ? t('journey_place', { a: x.from }) : t('journey_places', { a: x.from, b: x.to });

const phaseName = (t: Translate, p: 1 | 2 | 3) => (p === 3 ? t('journey_lava') : t('journey_phase', { n: p }));

/** "Fase 1 · Pregunta 16 de 34" (or "· Duelo" while a duel's own questions are on). */
export function Where({ j, duel }: { j: JourneyInfo; duel?: boolean }) {
  const t = useT();
  return (
    <>
      <b className={`jp${j.phase}`}>{phaseName(t, j.phase)}</b>
      {j.phase !== 3 && <> · {duel ? t('journey_duel') : t('question_x_of_y', { x: j.number, y: j.totals[j.phase - 1] })}</>}
    </>
  );
}

const nextDuel = (t: Translate, n: number) => (n <= 1 ? t('journey_duel_next') : t('journey_duel_in', { n }));
const nextLives = (t: Translate, j: JourneyInfo) => {
  const n = j.phase === 3 ? 0 : j.totals[j.phase - 1] - j.closed;
  return n <= 1 ? t('journey_lives_next') : t('journey_lives_in', { n });
};

/** Over a question on the big screen: the phase's bar, its duels, and what comes first. */
export function JourneyStrip({ g }: { g: PublicGameState }) {
  const t = useT();
  const j = g.journey!;
  if (j.phase === 3 || g.duel) return null; // a duel's own score is there instead
  const total = j.totals[j.phase - 1];
  const lives = total - j.closed;
  return (
    <div className="j-strip">
      <span>
        <Where j={j} />
      </span>
      <span className={`j-bar jp${j.phase}`} aria-hidden="true">
        <i style={{ width: `${(100 * (j.number - 0.5)) / total}%` }} />
        {j.duels[j.phase - 1].filter((d) => d > j.closed).map((d) => (
          <em key={d} style={{ left: `${(100 * d) / total}%` }} />
        ))}
        <b>❤️</b>
      </span>
      <span>{j.nextDuel !== null && j.nextDuel <= lives ? `⚔️ ${nextDuel(t, j.nextDuel)}` : `❤️ ${nextLives(t, j)}`}</span>
    </div>
  );
}

/** The map: the three phases on one line, where we are, and the two next things. */
export function JourneyMap({ g }: { g: PublicGameState & { leaderboard: PublicGameState['leaderboard'] } }) {
  const t = useT();
  const j = g.journey!;
  const leader = j.closed > 0 ? g.leaderboard?.[0] : undefined;
  const seg = (p: 1 | 2) => {
    const total = j.totals[p - 1];
    const done = j.phase > p ? total : j.phase === p ? j.closed : 0;
    return (
      <div className={`j-seg jp${p} ${j.phase === p ? 'now' : ''}`} style={{ flexGrow: Math.max(total, 16) }}>
        <div className="j-line">
          <i style={{ width: `${(100 * done) / total}%` }} />
          {j.duels[p - 1].map((d) => (
            <span key={d} className={`j-duel ${d <= done ? 'done' : ''}`} style={{ left: `${(100 * d) / total}%` }}>
              ⚔️
            </span>
          ))}
          {/* The one after the lives sits just before them: past them is where the marker starts. */}
          {(p === 1 ? [...j.rests[0].map((d) => (100 * d) / total), ...j.rests[1].map(() => 96)] : p === 2 && j.restFinal ? [96] : []).map((x) => (
            <span key={x} className="j-rest" style={{ left: `${x}%` }}>
              🥃
            </span>
          ))}
          <span className="j-heart">❤️</span>
          {j.phase === p && <Pin at={(100 * j.closed) / total} who={leader?.name} />}
        </div>
        <b>{phaseName(t, p)}</b>
        <span>{t(`journey_aim_${p}`)}</span>
      </div>
    );
  };
  return (
    <div className="journey">
      <h2 className="j-title">
        <Where j={j} />
        {j.nextRest !== null && <span className="j-next-rest">🥃 {j.nextRest <= 1 ? t('journey_rest_next') : t('journey_rest_in', { n: j.nextRest })}</span>}
      </h2>
      <div className="j-road">
        {seg(1)}
        {seg(2)}
        <div className={`j-seg jp3 ${j.phase === 3 ? 'now' : ''}`} style={{ flexGrow: 11 }}>
          <div className="j-line">
            <span className="j-fire">🔥</span>
            {j.phase === 3 && <Pin at={0} />}
          </div>
          <b>{phaseName(t, 3)}</b>
          <span>{t('journey_aim_3')}</span>
        </div>
      </div>
      <div className="j-cards">
        {j.nextDuel !== null && (
          <section>
            <h3>⚔️ {nextDuel(t, j.nextDuel)}</h3>
            <p>{t('journey_duel_rule', { n: j.steal })}</p>
          </section>
        )}
        {j.lives ? (
          <section className="wide">
            <h3>❤️ {nextLives(t, j)}</h3>
            <ul>
              {tiersOf(j.lives).map((x) => (
                <li key={x.from}>
                  <span>{hearts(x.n)}</span>
                  {tierName(t, x)}
                </li>
              ))}
            </ul>
            {j.phase === 2 && j.comeback > 0 && <p>{t('journey_comeback_rule', { n: j.comeback })}</p>}
          </section>
        ) : (
          <section className="wide">
            <h3>❤️ {t('journey_lava_rule')}</h3>
            <p>{t('journey_lava_rule2')}</p>
          </section>
        )}
      </div>
    </div>
  );
}

function Pin({ at, who }: { at: number; who?: string }) {
  const t = useT();
  return (
    <span className="j-pin" style={{ left: `${Math.max(at, 1.5)}%` }}>
      {who && (
        <span className="j-leader">
          <AvatarFace who={who} px={84} />
          <span>{t('journey_leader', { name: who })}</span>
        </span>
      )}
      <i>▼</i>
    </span>
  );
}

/** Lives being dealt, everyone on screen: the steps with more on the left, the rest on the right. */
export function DealScreen({ d }: { d: DealInfo }) {
  const t = useT();
  const base = (r: DealRow) => r.gained - (r.comeback ? 1 : 0);
  const least = Math.min(...d.rows.map(base));
  const steps = [...new Set(d.rows.map(base))].sort((a, b) => b - a);
  const group = (n: number, k: number) => {
    const rows = d.rows.filter((r) => base(r) === n);
    const [a, b] = [rows[0].rank, rows[rows.length - 1].rank];
    const name = tierName(t, { from: a, to: n === least && steps.length > 1 ? null : b });
    return (
      <section key={n} className={k === 0 && rows.length === 1 ? 'champ' : ''}>
        <h3>
          {name} · {t(n === 1 ? 'journey_n_life' : 'journey_n_lives', { n })}
        </h3>
        <ol>
          {rows.map((r) => (
            <li key={r.playerId} style={{ '--i': d.rows.length - r.rank } as CSSProperties}>
              <span className="d-rank">{r.rank}</span>
              <AvatarFace who={r.person ?? r.name} px={k === 0 && rows.length === 1 ? 96 : 60} />
              <span className="d-name">{r.name}</span>
              {r.comeback && <span className="d-back">{t('journey_comeback')} +1</span>}
              <span className="d-hearts">
                {hearts(d.number === 1 ? r.gained : r.had)}
                {d.number === 2 && hearts(r.gained, '💛')}
              </span>
            </li>
          ))}
        </ol>
      </section>
    );
  };
  const left = steps.filter((n) => n !== least || steps.length === 1);
  return (
    <div className="deal">
      <header>
        <h2>
          {t('deal_title')} <b className={`jp${d.number}`}>{t('journey_phase', { n: d.number }).toLowerCase()}</b>
        </h2>
        <p>{d.number === 1 ? t('deal_reset', { n: 1000 }) : t('deal_legend')}</p>
      </header>
      <div className="deal-cols">
        <div>{left.map(group)}</div>
        {steps.length > 1 && <div>{group(least, 9)}</div>}
      </div>
    </div>
  );
}

/** My lives, on my phone. */
export function DealPhone({ d, me }: { d: DealInfo; me: PlayerSelf }) {
  const t = useT();
  const r = d.rows.find((x) => x.playerId === me.playerId);
  if (!r) return null;
  return (
    <section className="card center">
      <p className="hint">{t('deal_my_place', { n: r.rank, p: d.number })}</p>
      <h2>{t(r.gained === 1 ? 'deal_you_get_1' : 'deal_you_get', { n: r.gained })}</h2>
      <p className="deal-my-hearts">
        {hearts(d.number === 1 ? r.gained : r.had)}
        {d.number === 2 && hearts(r.gained, '💛')}
      </p>
      {r.comeback && <p className="comeback">💪 {t('journey_comeback')}: +1</p>}
      <p>{d.number === 1 ? t('deal_reset', { n: me.score }) : t('deal_total', { n: r.had + r.gained })}</p>
    </section>
  );
}

/** The map on a phone: the same facts, as text. */
export function JourneyPhone({ j }: { j: JourneyInfo }) {
  const t = useT();
  return (
    <section className="card center">
      <h2>
        <Where j={j} />
      </h2>
      {j.nextDuel !== null && <p>⚔️ {nextDuel(t, j.nextDuel)}</p>}
      <p>❤️ {j.lives ? nextLives(t, j) : t('journey_lava_rule')}</p>
      {j.lives && (
        <ul className="j-phone-tiers">
          {tiersOf(j.lives).map((x) => (
            <li key={x.from}>
              <span>{hearts(x.n)}</span> {tierName(t, x)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
