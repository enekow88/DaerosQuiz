import type { CSSProperties } from 'react';
import type { DuelInfo, HostGameState, SurvivalInfo } from '../../../shared/protocol';
import { useT } from '../i18n';
import { AvatarFace, AvatarFigure } from './Avatar';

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
      <span className="round-n">{t('arcade_round', { n: g.questionIndex + 1 })}</span>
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
