import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { fooledMany, type DuelInfo, type HostGameState, type SurvivalInfo } from '../../../shared/protocol';
import { useT } from '../i18n';
import { AvatarFace, AvatarFigure } from './Avatar';
import { PIT, pitBackAt, suddenDelay } from './broadcast';
import { sfx } from './sound';

// The lunch game's arcade look on the big screen (only with an avatar pack: `.present.arcade`),
// after the duel's VS: thick outlined lettering and flat strong colours for short words and names
// only — a question and its answers keep the plain big type, it reads better in sentences.
// Everything enters once and then holds still.

/** A duel's result as a fighting game's K.O.: the winner on their side of the VS, the loser down. */
export function DuelKO({ d }: { d: DuelInfo }) {
  const t = useT();
  if (!d.a || !d.b) return null;
  const won = d.winner ? (d.winner === 'a' ? d.a : d.b) : null;
  const lost = d.winner ? (d.winner === 'a' ? d.b : d.a) : null;
  const backers = d.winner ? d.backers[d.winner] : [];
  const side = (s: 'a' | 'b') => {
    const p = s === 'a' ? d.a! : d.b!;
    const state = !d.winner ? 'espera' : d.winner === s ? 'lider' : 'fallo';
    return (
      <div className={`ko-side ${s} ${d.winner === s ? 'won' : d.winner ? 'lost' : ''}`}>
        <AvatarFigure who={p.person ?? p.name} state={state} />
      </div>
    );
  };
  return (
    <div className="arcade-ko">
      <div className="ko-bg" />
      {side('a')}
      {side('b')}
      <div className="ko-center">
        <p className="ko-title">{d.winner ? t('arcade_ko') : t('arcade_draw')}</p>
        {won && <p className="ko-winner">{t('arcade_wins', { name: won.name.toUpperCase() })}</p>}
        <p className="ko-score">
          {d.a.name} <b>{d.a.wins}</b> – <b>{d.b.wins}</b> {d.b.name}
        </p>
        {won && lost && d.steal > 0 && <p className="ko-steal">💰 {t('arcade_steal', { n: d.steal, name: lost.name })}</p>}
        {backers.length > 0 && (
          <div className="ko-backers">
            <span>🎲 {t('arcade_backers', { n: d.betBonus })}</span>
            <span className="ko-faces">
              {backers.map((b) => (
                <AvatarFace key={b.playerId} who={b.person ?? b.name} px={64} />
              ))}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/** "QUESTION 7" (and a wager's or a duel's tag) across the screen while the question is first read. */
export function RoundBanner({ g }: { g: HostGameState }) {
  const t = useT();
  const s = g.survival;
  if (s?.stage === 'play') {
    const left = s.players.filter((p) => p.outAt === null).length;
    return (
      <div className="round-banner" aria-hidden="true">
        <span className="round-n">{t('survival_round', { n: s.number })}</span>
        <span className="round-tag">{s.sudden ? `☠️ ${t('survival_sudden')}` : `❤️ ${t('survival_left', { n: left })}`}</span>
      </div>
    );
  }
  const last = g.questionIndex === g.questionCount - 1;
  const tag = g.duel?.stage === 'play' ? `⚔️ ${t('arcade_duel', { n: g.duel.number })}` : g.wager ? `🎲 ${t('arcade_wager')}` : last ? t('arcade_last') : null;
  return (
    <div className="round-banner" aria-hidden="true">
      {/* In a game in phases a duel's questions have no number of their own. */}
      {!(g.journey && g.duel) && <span className="round-n">{t('arcade_round', { n: g.journey ? g.journey.closed + 1 : g.questionIndex + 1 })}</span>}
      {tag && <span className="round-tag">{tag}</span>}
    </div>
  );
}

/** The lobby as a character select: every guest's tile, lit with their avatar once they're in. */
export function CharacterSelect({ g }: { g: HostGameState }) {
  const t = useT();
  const roster = g.roster ?? [];
  const byName = new Map(g.players.map((p) => [p.name, p]));
  const missing = roster.filter((n) => !byName.has(n)).length;
  return (
    <div className="char-select">
      <ul className="char-grid" style={{ '--n': roster.length } as CSSProperties}>
        {roster.map((n) => {
          const p = byName.get(n);
          return (
            <li key={n} className={p ? (p.connected ? 'in' : 'in away') : 'out'}>
              <div className="char-art">
                {p ? <AvatarFigure who={n} state={p.connected ? 'llega' : 'ausente'} then={p.connected ? 'espera' : undefined} /> : <AvatarFace who={n} px={96} />}
              </div>
              <span className="char-name">{n}</span>
            </li>
          );
        })}
      </ul>
      <p className={`char-status ${missing ? '' : 'ready'}`}>{missing ? t('arcade_waiting', { n: missing }) : t('arcade_ready')}</p>
    </div>
  );
}

/** A person's fighter nickname (EL GENERAL…), from the avatar pack. */
export function Nickname({ who }: { who: string }) {
  const nick = window.DQAvatars?.apodo(who);
  return nick ? <p className="arcade-nick">{nick}</p> : null;
}

/** Hearts: the lives left full, the lost ones empty (`broke`: the last few just lost, they crack). */
export function Hearts({ lives, start, broke = 0 }: { lives: number; start: number; broke?: number }) {
  return (
    <span className="hearts" aria-label={`${lives}/${start}`}>
      {Array.from({ length: start }, (_, i) => (
        <span key={i} className={i < lives ? 'heart on' : i < lives + broke ? 'heart broke' : 'heart'}>
          {i < lives ? '❤️' : i < lives + broke ? '💔' : '🖤'}
        </span>
      ))}
    </span>
  );
}

/** The final elimination round's own screens: everyone's lives (intro), the last one standing (result). */
export function SurvivalScreen({ s }: { s: SurvivalInfo }) {
  const t = useT();
  if (s.stage === 'result' && s.winner) {
    const w = s.winner;
    return (
      <div className="survival-win">
        <p className="survival-title">{t('survival_champion')}</p>
        <div className="survival-hero">
          <AvatarFigure who={w.person ?? w.name} state="lider" />
        </div>
        <p className="survival-winner">{t('survival_wins', { name: w.name.toUpperCase() })}</p>
      </div>
    );
  }
  return (
    <div className="survival-intro">
      <p className="survival-title">{t('survival_title')}</p>
      <ul className="char-grid survival-grid" style={{ '--n': s.players.length } as CSSProperties}>
        {s.players.map((p) => (
          <li key={p.playerId} className="in">
            <div className="char-art">
              <AvatarFigure who={p.person ?? p.name} state="espera" />
            </div>
            <Hearts lives={p.lives} start={p.start} />
            <span className="char-name">{p.name}</span>
          </li>
        ))}
      </ul>
      <p className="survival-rules">
        {t('survival_rules')}
        {s.suddenAfter > 0 && <> · ☠️ {t('survival_sudden_from', { n: s.suddenAfter + 1 })}</>}
      </p>
    </div>
  );
}

/** At a reveal of the round: everyone's lives, who lost one or fell, whose question it was, the ghosts. */
export function SurvivalBoard({ s }: { s: SurvivalInfo }) {
  const t = useT();
  return (
    <div className="survival-board">
      {s.saved && <p className="survival-note">😮‍💨 {t('survival_saved')}</p>}
      {s.immune && <p className="survival-note">🛡️ {t('survival_immune', { name: s.immune.name })}</p>}
      <ul className="survival-row">
        {s.players.map((p) => {
          const fell = p.outAt !== null && p.lost > 0;
          return (
            <li key={p.playerId} className={p.outAt === null ? (p.lost ? 'hit' : '') : fell ? 'fell' : 'gone'}>
              <AvatarFace who={p.person ?? p.name} px={72} />
              <span className="sv-name">{p.name}</span>
              {p.back && <span className="pit-back">{t('survival_back')}</span>}
              {fell ? <span className="sv-out">{t('survival_out')}</span> : p.outAt === null ? <Hearts lives={p.lives} start={p.start} broke={p.lost} /> : <span className="sv-dead">☠️</span>}
            </li>
          );
        })}
      </ul>
      {s.ghosts.length > 0 && (
        <p className="survival-ghosts">
          👻 {t('survival_ghosts')}{' '}
          {s.ghosts.map((p) => (
            <span key={p.playerId} className="sv-ghost">
              <AvatarFace who={p.person ?? p.name} px={40} /> {p.name}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

// ---- Last one standing: the lava pit. Everyone stands on their own rock pillar over the lava: each
// life lost sinks it a step (on 2 lives they wobble on the edge, on 1 their backside burns); at 0 they
// drop in and come back as a ghost. Only between questions: nothing moves while one is being read.

type PitMode = 'intro' | 'reveal' | 'result';
/** Reveal timeline (ms): the camera comes down, the drum roll, then the losses one by one. */
const PIT_ROLL_MS = 2200;
const PIT_HIT_MS = PIT.hit;
const PIT_EACH_MS = PIT.each;
/** After the last fall, whoever comes back: one at a time. */
const PIT_BACK_MS = PIT.back;

const restState = (steps: number) => (steps <= 0 ? 'fallo' : steps === 1 ? 'quema' : steps === 2 ? 'borde' : 'espera');

export function LavaPit({ s, mode, sound = false }: { s: SurvivalInfo; mode: PitMode; sound?: boolean }) {
  const t = useT();
  // Always the same places (most lives at the start first), so nobody jumps around between questions.
  const people = useMemo(() => [...s.players].sort((a, b) => b.start - a.start || a.name.localeCompare(b.name)), [s]);
  const max = Math.max(1, ...people.map((p) => p.start));
  const losers = mode === 'reveal' ? people.filter((p) => p.lost > 0) : [];
  // Back from the lava: ghosts until everyone who had to fall has, then up they come.
  const backs = mode === 'reveal' ? people.filter((p) => p.back) : [];
  const [risen, setRisen] = useState<string[]>([]);
  const [steps, setSteps] = useState<Record<string, number>>(() =>
    Object.fromEntries(people.map((p) => [p.playerId, mode === 'intro' || p.back ? 0 : mode === 'reveal' ? p.lives + p.lost : p.lives])),
  );
  const [stage, setStage] = useState<'still' | 'roll' | 'saved' | 'done'>('still');
  const [hit, setHit] = useState<string[]>([]);
  const [falling, setFalling] = useState<string[]>([]);
  const [ghosted, setGhosted] = useState<string[]>([]);
  const winner = mode === 'result' ? s.winner?.playerId : undefined;

  useEffect(() => {
    const timers: number[] = [];
    let falls = 0; // the stands groan once per reveal
    const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));
    const put = (id: string, n: number) => setSteps((x) => ({ ...x, [id]: n }));
    if (mode === 'intro') people.forEach((p, k) => at(500 + k * 180, () => put(p.playerId, p.lives)));
    if (mode === 'reveal') {
      at(PIT_ROLL_MS, () => {
        setStage('roll');
        if (sound) sfx.drumroll();
      });
      if (s.saved)
        at(PIT_HIT_MS, () => {
          setStage('saved');
          if (sound) sfx.phew();
        });
      losers.forEach((p, k) => {
        const when = PIT_HIT_MS + k * PIT_EACH_MS;
        at(when, () => {
          put(p.playerId, p.lives);
          setHit((h) => [...h, p.playerId]);
          if (sound) sfx.sizzle();
        });
        if (p.lives === 0) {
          at(when + 700, () => {
            setFalling((f) => [...f, p.playerId]);
            if (sound) sfx.splash();
            if (sound && !falls++) sfx.groan();
          });
          at(when + 2200, () => setGhosted((g) => [...g, p.playerId]));
        }
      });
      backs.forEach((p, k) =>
        at(pitBackAt(losers.length) + k * PIT_BACK_MS, () => {
          put(p.playerId, p.lives);
          setRisen((r) => [...r, p.playerId]);
          if (sound) sfx.fanfare();
        }),
      );
      at(PIT_HIT_MS + losers.length * PIT_EACH_MS + 1000, () => setStage((x) => (x === 'roll' ? 'done' : x)));
    }
    return () => timers.forEach(clearTimeout);
    // Once per screen (each reveal is a new one).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ghostIds = new Set(s.ghosts.map((g) => g.playerId));
  return (
    <div
      className={`lava-scene ${stage} ${s.sudden ? 'sudden' : ''} ${mode === 'result' ? 'cooled' : ''}`}
      style={{ '--n': people.length, '--max': max } as CSSProperties}
    >
      <div className="lava-pit">
        {people.map((p) => {
          const id = p.playerId;
          const n = steps[id] ?? 0;
          // Out before this screen, or fell on it and has surfaced again.
          const rising = p.back && mode === 'reveal' && risen.includes(id);
          const ghost = (p.back && mode === 'reveal' && !rising) || (p.outAt !== null && (mode !== 'reveal' || p.lost === 0 || ghosted.includes(id)));
          const falls = falling.includes(id) && !ghosted.includes(id);
          const immune = mode === 'reveal' && s.immune?.playerId === id;
          const state = id === winner ? 'primero' : ghost ? 'fallo' : rising ? 'acierto' : falls ? 'baja' : mode === 'intro' && n === 0 ? 'llega' : restState(Math.ceil(n));
          const cls = [ghost && 'ghost', rising && 'risen', falls && 'falls', immune && 'immune', hit.includes(id) && 'hit', mode === 'intro' && n === 0 && 'hidden', id === winner && 'winner'].filter(Boolean).join(' ');
          return (
            <div key={id} className={`pit-col ${cls}`} style={{ '--st': ghost ? 0 : n } as CSSProperties}>
              <div className="pit-pillar" />
              <div className="pit-fig">
                <AvatarFigure who={p.person ?? p.name} state={state} />
                {ghost && mode === 'reveal' && ghostIds.has(id) && <span className="pit-ghost-ok">{p.back ? `${s.reviveRun}/${s.reviveRun}` : p.run ? `${p.run}/${s.reviveRun}` : '✓'}</span>}
              </div>
              <span className="pit-steam" />
              <span className="pit-splash" />
            </div>
          );
        })}
        <div className="lava" />
      </div>
      <div className="pit-labels">
        {people.map((p) => {
          const n = steps[p.playerId] ?? 0;
          const rising = p.back && risen.includes(p.playerId);
          const out = (p.back && !rising) || (p.outAt !== null && (mode !== 'reveal' || p.lost === 0 || falling.includes(p.playerId)));
          return (
            <div key={p.playerId} className={`pit-label ${out ? 'out' : ''}`}>
              <span className="pit-name">{p.name}</span>
              {rising && <span className="pit-back">{t('survival_back')}</span>}
              {out ? (
                <span className="pit-dead">{falling.includes(p.playerId) && mode === 'reveal' ? t('survival_out') : '☠️'}</span>
              ) : rising ? null : p.start > 3 ? (
                // Too many hearts for the column: a number.
                <span className="pit-count">{hit.includes(p.playerId) && p.lost ? '💔' : '❤️'} {Math.min(p.start, Math.ceil(n))}</span>
              ) : (
                <Hearts lives={Math.min(p.start, Math.ceil(n))} start={p.start} broke={hit.includes(p.playerId) ? p.lost : 0} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The round's own screens with avatars: everyone onto their pillar (intro), the last one standing (result). */
export function LavaScreen({ s, sound }: { s: SurvivalInfo; sound: boolean }) {
  const t = useT();
  const w = s.stage === 'result' ? s.winner : null;
  return (
    <div className={`lava-screen ${w ? 'result' : 'intro'}`}>
      <p className="survival-title">{w ? t('survival_champion') : t('survival_title')}</p>
      <div className="lava-stage">
        <LavaPit s={s} mode={w ? 'result' : 'intro'} sound={sound} />
        {/* The last one standing, big, on a pillar rising from the cooled lava; the ghosts behind. */}
        {w && (
          <div className="lava-hero">
            <div className="lava-hero-fig">
              <AvatarFigure who={w.person ?? w.name} state="primero" />
            </div>
            <div className="lava-hero-pillar" />
          </div>
        )}
      </div>
      {w ? (
        <p className="survival-winner">{t('survival_wins', { name: w.name.toUpperCase() })}</p>
      ) : (
        <p className="survival-rules">
          {t('survival_rules')}
          {s.suddenAfter > 0 && <> · ☠️ {t('survival_sudden_from', { n: s.suddenAfter + 1 })}</>}
        </p>
      )}
    </div>
  );
}

/** The next question is sudden death: said big, as Fabio and Luciana announce it. */
function SuddenSign({ ms, sound }: { ms: number; sound: boolean }) {
  const t = useT();
  const [on, setOn] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => {
      setOn(true);
      if (sound) sfx.slam();
    }, ms);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!on) return null;
  return (
    <div className="sudden-sign">
      <b>☠️ {t('survival_sudden')} ☠️</b>
      <span>{t('survival_sudden_rule')}</span>
    </div>
  );
}

/** At a reveal of the round: after the answer, the camera comes down to the pit. */
export function LavaReveal({ s, sound }: { s: SurvivalInfo; sound: boolean }) {
  const t = useT();
  return (
    <div className="lava-overlay">
      {s.saved && <p className="lava-note">😮‍💨 {t('survival_saved')}</p>}
      {s.immune && <p className="lava-note">🛡️ {t('survival_immune', { name: s.immune.name })}</p>}
      {s.sudden && <p className="lava-note sudden">☠️ {t('survival_sudden')}</p>}
      <LavaPit s={s} mode="reveal" sound={sound} />
      {s.suddenNext && <SuddenSign ms={suddenDelay(s)} sound={sound} />}
    </div>
  );
}

/** What a player's figure does at a question's reveal: the subject who fooled the room, the most voted, a bet, or right/wrong. */
function revealState(g: HostGameState, p: HostGameState['players'][number]): string {
  const r = g.reveal;
  if (r?.fooled?.name === p.name) return fooledMany(r.fooled) ? 'engano' : 'parcial';
  if (r?.shamed?.names.includes(p.name)) return 'verguenza';
  if (p.bet !== null) return p.bet > 0 ? 'gana' : p.bet < 0 ? 'pierde' : 'suelo';
  if (p.fraction === null) return 'sinrespuesta';
  return p.fraction >= 1 ? 'acierto' : p.fraction > 0 ? 'parcial' : 'fallo';
}

/**
 * Everyone along the bottom of a question, always in guest-list order (each one finds themselves
 * in the same spot every time). While a question is read and answered nothing moves: still faces,
 * lit up with a ✓ once they've answered. While betting they decide and then hold; at the reveal
 * each one reacts to how it went. In a duel the two duellists stand out.
 */
export function Crowd({ g }: { g: HostGameState }) {
  const order = g.roster ?? g.players.map((p) => p.name);
  const byName = new Map(g.players.map((p) => [p.name, p]));
  const people = order.map((n) => byName.get(n)).filter((p): p is HostGameState['players'][number] => !!p);
  const still = g.phase === 'intro' || g.phase === 'open';
  const duellist = (n: string) => !!g.duel && (g.duel.a?.name === n || g.duel.b?.name === n);
  return (
    <ul className={`crowd ${still ? 'still' : 'moving'}`} style={{ '--n': people.length } as CSSProperties} aria-hidden="true">
      {people.map((p) => {
        const done = g.phase !== 'intro' && p.answered;
        const cls = [done ? 'done' : '', !p.connected ? 'away' : '', duellist(p.name) ? 'duellist' : ''].join(' ');
        return (
          <li key={p.id} className={cls}>
            {still ? (
              <AvatarFace who={p.name} px={72} />
            ) : (
              <AvatarFigure who={p.name} state={g.phase === 'wager' ? (p.answered ? 'decidido' : 'decide') : revealState(g, p)} />
            )}
            {still && done && <span className="crowd-check">✓</span>}
          </li>
        );
      })}
    </ul>
  );
}
