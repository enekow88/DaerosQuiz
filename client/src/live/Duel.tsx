// Duels (settings.duelEvery): the leader picks two players for a 1 v 1, best of 3; only they answer its
// questions, the others back one of them; the winner takes points from the loser.
import { useEffect, useRef, useState } from 'react';
import { DUEL_PICK_MS, DUEL_VS_MS, type DuelInfo, type DuelSide, type LiveErrorCode, type PlayerSelf, type PublicGameState } from '../../../shared/protocol';
import { useT } from '../i18n';
import { ACK_TIMEOUT_MS, checkSocket, serverNow, socket } from '../socket';
import { AVATARS_BASE, type Arcade } from './useAvatars';
import { Countdown } from './components';
import { AvatarFigure } from './Avatar';

export const duelSideOf = (d: DuelInfo, playerId: string): DuelSide | null => (d.a?.playerId === playerId ? 'a' : d.b?.playerId === playerId ? 'b' : null);
const nameOf = (d: DuelInfo, side: DuelSide | null) => (side === 'a' ? d.a?.name : side === 'b' ? d.b?.name : undefined) ?? '';

/** "⚔️ Duel 2 · Ana 1 – 0 Borja": on every screen while a duel's questions are on. */
export function DuelScore({ d }: { d: DuelInfo }) {
  const t = useT();
  return (
    <div className="duel-score">
      <span className="duel-tag">{t('duel_title', { n: d.number })}</span>
      {d.a && d.b && (
        <span className="duel-line">
          <b className={d.point === 'a' ? 'duel-scored' : ''}>{d.a.name}</b> {d.a.wins} – {d.b.wins} <b className={d.point === 'b' ? 'duel-scored' : ''}>{d.b.name}</b>
        </span>
      )}
    </div>
  );
}

/** At a duel question's reveal: who took the point. */
export function DuelPoint({ d }: { d: DuelInfo }) {
  const t = useT();
  return <p className="duel-point">{d.point ? `🎯 ${t('duel_point', { name: nameOf(d, d.point) })}` : t('duel_no_point')}</p>;
}

/** The phone of someone not in the duel while its question is open. */
export function DuelWatch({ d }: { d: DuelInfo }) {
  const t = useT();
  return (
    <section className="card center">
      <DuelScore d={d} />
      <p className="duel-watch">👀 {t('duel_watch', { a: d.a?.name ?? '', b: d.b?.name ?? '' })}</p>
    </section>
  );
}

/** The phone in a duel's own screens: the leader's pick, backing a side, the result. */
export function DuelPhone({ game, me }: { game: PublicGameState; me: PlayerSelf }) {
  const t = useT();
  const d = game.duel!;
  const [chosen, setChosen] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<LiveErrorCode | 'offline' | null>(null);
  const mine = duelSideOf(d, me.playerId);
  const ack = (err: Error | null, r?: { ok: boolean; error?: LiveErrorCode }) => {
    setSending(false);
    if (err) {
      setError('offline');
      return checkSocket();
    }
    if (r && !r.ok) setError(r.error ?? null);
  };

  if (d.stage === 'pick') {
    const need = d.fixed ? 1 : 2;
    if (d.picker?.playerId !== me.playerId) {
      return (
        <section className="card center">
          <h2>{t('duel_title', { n: d.number })}</h2>
          <p className="duel-picking">{d.picker ? t('duel_picking', { name: d.picker.name }) : t('duel_picking_auto')}</p>
          {d.fixed && <p className="hint">{t('duel_fixed', { name: d.fixed.name })}</p>}
          {d.endsAt && <Countdown endsAt={d.endsAt} totalMs={DUEL_PICK_MS} pausedAt={game.pausedAt} />}
        </section>
      );
    }
    const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id].slice(-need)));
    const send = () => {
      setError(null);
      setSending(true);
      socket.timeout(ACK_TIMEOUT_MS).emit('player:duelPick', { players: chosen }, ack);
    };
    return (
      <section className="card center">
        <h2>{t('duel_title', { n: d.number })}</h2>
        <p className="duel-picking">{d.fixed ? t('duel_pick_you_fixed', { name: d.fixed.name }) : t('duel_pick_you')}</p>
        <div className="duel-choices">
          {d.eligible.map((p) => (
            <button key={p.playerId} className={chosen.includes(p.playerId) ? 'primary' : ''} aria-pressed={chosen.includes(p.playerId)} onClick={() => toggle(p.playerId)}>
              {p.playerId === me.playerId ? t('duel_me', { name: p.name }) : p.name}
            </button>
          ))}
        </div>
        <button className="primary duel-go" disabled={chosen.length !== need || sending || game.paused} onClick={send}>
          ⚔️ {t('duel_pick_send')}
        </button>
        {error && <p className="field-error">{t(`live_err_${error}`)}</p>}
        {d.endsAt && <Countdown endsAt={d.endsAt} totalMs={DUEL_PICK_MS} pausedAt={game.pausedAt} />}
      </section>
    );
  }

  if (d.stage === 'vs') {
    const bet = (side: DuelSide) => {
      setError(null);
      setSending(true);
      socket.timeout(ACK_TIMEOUT_MS).emit('player:duelBet', { side }, ack);
    };
    return (
      <section className="card center">
        <h2>{t('duel_title', { n: d.number })}</h2>
        <p className="duel-vs-line">
          <b>{d.a?.name}</b> <span className="duel-vs">{t('duel_vs')}</span> <b>{d.b?.name}</b>
        </p>
        {mine ? (
          <>
            <p className="duel-you">{t('duel_you', { name: nameOf(d, mine === 'a' ? 'b' : 'a') })}</p>
            <p className="hint">{t('duel_rules')}</p>
          </>
        ) : me.duelBet ? (
          <p className="duel-you">{t('duel_bet_done', { name: nameOf(d, me.duelBet) })}</p>
        ) : (
          <>
            <p className="duel-picking">{t('duel_bet_q')}</p>
            <div className="duel-choices two">
              {(['a', 'b'] as const).map((s) => (
                <button key={s} className="primary" disabled={sending || game.paused} onClick={() => bet(s)}>
                  {nameOf(d, s)}
                </button>
              ))}
            </div>
            <p className="hint">{t('duel_bet_hint', { n: d.betBonus })}</p>
          </>
        )}
        {error && <p className="field-error">{t(`live_err_${error}`)}</p>}
        {d.endsAt && <Countdown endsAt={d.endsAt} totalMs={DUEL_VS_MS} pausedAt={game.pausedAt} />}
      </section>
    );
  }

  // result
  const r = me.lastResult?.duel;
  const verdict = r?.role === 'won' || r?.role === 'bet_won' ? 'right' : r?.role === 'lost' || r?.role === 'bet_lost' ? 'wrong' : 'none';
  return (
    <section className={`card center verdict verdict-${verdict}`}>
      <DuelResultHead d={d} />
      {r?.role === 'won' && <p className="big-number">+{r.delta}</p>}
      {r?.role === 'lost' && (r.delta < 0 ? <p className="big-number lost">−{-r.delta}</p> : <p>{t('duel_lost_floor')}</p>)}
      {r?.role === 'bet_won' && <p className="wager-result won">🎲 {t('duel_bet_won', { n: r.delta })}</p>}
      {r?.role === 'bet_lost' && <p className="wager-result lost">🎲 {t('duel_bet_lost')}</p>}
      <p className="muted">{t('n_points', { n: me.score })}</p>
    </section>
  );
}

function DuelResultHead({ d }: { d: DuelInfo }) {
  const t = useT();
  const w = nameOf(d, d.winner);
  const l = nameOf(d, d.winner === 'a' ? 'b' : 'a');
  return (
    <>
      <p className="hint">{t('duel_title', { n: d.number })}</p>
      <h2 className="verdict-title">{d.winner ? t('duel_winner', { name: w }) : t('duel_draw')}</h2>
      {d.a && d.b && (
        <p className="duel-vs-line">
          {d.a.name} {d.a.wins} – {d.b.wins} {d.b.name}
        </p>
      )}
      {d.winner && d.steal > 0 && <p className="duel-steal">💰 {t('duel_steal', { w, n: d.steal, l })}</p>}
      {d.winner && d.a && d.b && (
        <div className="duel-figs">
          <AvatarFigure who={(d.winner === 'a' ? d.a : d.b).person ?? w} state="lider" />
          <AvatarFigure who={(d.winner === 'a' ? d.b : d.a).person ?? l} state="fallo" />
        </div>
      )}
    </>
  );
}

/** The big screen (and the host's) in a duel's own screens. */
export function DuelStage({ g }: { g: PublicGameState }) {
  const t = useT();
  const d = g.duel!;
  if (d.stage === 'pick') {
    return (
      <div className="duel-stage center">
        <h2 className="duel-big">{t('duel_title', { n: d.number })}</h2>
        <p className="duel-picking">{d.picker ? t('duel_picking', { name: d.picker.name }) : t('duel_picking_auto')}</p>
        {d.fixed && <p className="duel-fixed">{t('duel_fixed', { name: d.fixed.name })}</p>}
        <ul className="name-chips">
          {d.eligible.map((p) => (
            <li key={p.playerId}>{p.name}</li>
          ))}
        </ul>
        {d.endsAt && <Countdown endsAt={d.endsAt} totalMs={DUEL_PICK_MS} pausedAt={g.pausedAt} />}
      </div>
    );
  }
  if (d.stage === 'vs') {
    return (
      <div className="duel-stage center">
        <h2 className="duel-big">{t('duel_title', { n: d.number })}</h2>
        <div className="duel-face-off">
          <div>
            <p className="duel-name">{d.a?.name}</p>
            <p className="hint">{t('duel_backers', { n: d.bets.a })}</p>
          </div>
          <span className="duel-vs big">{t('duel_vs')}</span>
          <div>
            <p className="duel-name">{d.b?.name}</p>
            <p className="hint">{t('duel_backers', { n: d.bets.b })}</p>
          </div>
        </div>
        <p className="duel-picking">{t('duel_vote_now')}</p>
        <p className="hint">{t('duel_rules')}</p>
        {d.endsAt && <Countdown endsAt={d.endsAt} totalMs={DUEL_VS_MS} pausedAt={g.pausedAt} />}
      </div>
    );
  }
  return (
    <div className="duel-stage center">
      <DuelResultHead d={d} />
    </div>
  );
}

/** The big screen's VS (stage `vs`) in the lunch game's arcade style: needs the game's avatar pack (useAvatars). */
export function DuelArcade({ d }: { d: DuelInfo }) {
  const t = useT();
  const host = useRef<HTMLDivElement>(null);
  const arcade = useRef<Arcade | null>(null);
  useEffect(() => {
    if (!host.current || !window.DQAvatars) return;
    arcade.current = window.DQAvatars.arcade(host.current, { base: AVATARS_BASE, now: serverNow });
    return () => {
      arcade.current?.destroy();
      arcade.current = null;
    };
  }, []);
  useEffect(() => {
    arcade.current?.update(d, {
      title: t('duel_title_plain', { n: d.number }),
      best: t('duel_best_of'),
      bet: t('duel_arcade_bet'),
      betSub: t('duel_bet_hint', { n: d.betBonus }),
      steal: t('duel_arcade_steal', { n: d.stake }),
      stealSub: t('duel_arcade_steal_sub'),
      rules: d.watchBonus > 0 ? t('duel_arcade_rules_watch', { n: d.watchBonus }) : t('duel_arcade_rules'),
      cheers: t('duel_cheers').split('|'),
    });
  }, [d]);
  return <div className="duel-arcade" ref={host} />;
}
