import { useState, type ReactNode } from 'react';
import { WAGER_MS, type LiveErrorCode, type PlayerSelf, type PublicGameState, type WagerInfo } from '../../../shared/protocol';
import { FINAL_MAX_TIMES, LADDER_TIMES, finalStake, ladderStake, wagerStake } from '../../../shared/scoring';
import { useT } from '../i18n';
import { ACK_TIMEOUT_MS, checkSocket, socket } from '../socket';
import { Countdown } from './components';
import { Where } from './Journey';

/** "🎲 Wager!" with the hint, the rules and the betting countdown: phone, presenter and host. */
export function WagerHead({ game, w, where }: { game: PublicGameState; w: WagerInfo; where?: ReactNode }) {
  const t = useT();
  return (
    <div className="wager-head">
      <div className="hint">{where ?? (game.journey ? <Where j={game.journey} /> : t('question_x_of_y', { x: game.questionIndex + 1, y: game.questionCount }))}</div>
      {w.mode === 'final' && <p className="wager-final">🏁 {t('wager_final_phase', { n: w.points * FINAL_MAX_TIMES })}</p>}
      <h2>🎲 {t('wager_title')}</h2>
      {w.hint && <p className="wager-hint">{w.hint}</p>}
      <p className="muted">{t('wager_rules', { n: w.points })}</p>
      {w.mode === 'ladder' && (
        <p className="wager-ladder">
          {t('wager_ladder_rules', { a: w.points * LADDER_TIMES.podium, b: w.points * LADDER_TIMES.middle, c: w.points * LADDER_TIMES.bottom })}
        </p>
      )}
      {w.endsAt && <Countdown endsAt={w.endsAt} totalMs={WAGER_MS} pausedAt={game.pausedAt} />}
    </div>
  );
}

/**
 * The player's bet: four buttons with what each stakes, then "You bet 500".
 * Not picking in time means no bet, so "Nothing" is the one shown as the
 * default; none of them looks selected before a tap (a tap is final).
 */
export function WagerScreen({ game, me }: { game: PublicGameState; me: PlayerSelf }) {
  const t = useT();
  const w = game.wager!;
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<LiveErrorCode | 'offline' | null>(null);
  // Ladder: the server says how much I may bet (my zone's cap); share = % of the cap.
  const ladder = w.mode === 'ladder';
  const offer = ladder && me.questionIndex === game.questionIndex ? me.wagerOffer : null;
  const amount = (share: number) =>
    ladder ? ladderStake(offer?.cap ?? 0, share) : w.mode === 'final' ? finalStake(me.score, w.points, share) : wagerStake(me.score, w.points, share);
  const label = (share: number) =>
    share === 0
      ? t('wager_none')
      : ladder
        ? share === 100
          ? `🔥 ${t('wager_max')}`
          : t('wager_half')
        : share === 100
          ? `🔥 ${t('wager_all_in')}`
          : share === Math.max(...w.shares)
            ? `🔥 ${share}%`
            : `${share}%`;
  const place = (share: number) => {
    setSending(true);
    socket.timeout(ACK_TIMEOUT_MS).emit('player:bet', { questionIndex: game.questionIndex, share }, (err, r) => {
      setSending(false);
      // No answer from the server: the buttons come back and the socket is checked.
      if (err) checkSocket();
      setError(err ? 'offline' : r.ok ? null : r.error);
    });
  };
  return (
    <section className="card center wager-screen">
      <WagerHead game={game} w={w} />
      {me.bet ? (
        <>
          <p className="big-number">{me.bet.amount > 0 ? t('wager_you_bet', { n: me.bet.amount }) : t('wager_no_bet')}</p>
          <p className="muted">{t('wager_decided', { n: w.decided, total: game.playerCount })}</p>
        </>
      ) : (
        <>
          {offer ? (
            <p className="wager-offer">{t(`wager_zone_${offer.zone}`, { n: offer.cap })}</p>
          ) : (
            <p>{t('wager_pick')}</p>
          )}
          <p className="hint">{t('wager_final')}</p>
          {!ladder && me.score < w.points && <p className="hint">{t('wager_house', { n: w.points })}</p>}
          <div className={ladder ? "wager-buttons ladder" : "wager-buttons"}>
            {w.shares.map((share) => (
              <button key={share} className={share === 0 ? 'wager-default' : ''} disabled={sending || game.paused || (ladder && !offer)} onClick={() => place(share)}>
                <span className="wager-share">{label(share)}</span>
                <span className="wager-amount">{share === 0 ? t('wager_default') : t('n_points', { n: amount(share) })}</span>
              </button>
            ))}
          </div>
          {error && <p className="field-error">{t(`live_err_${error}`)}</p>}
        </>
      )}
    </section>
  );
}

/**
 * One line while the bet is on. With `me` (phone): what I have at stake.
 * Without (big screens): only counts, "3 went all in" (bets stay private).
 */
export function WagerBadge({ w, me }: { w: WagerInfo; me?: PlayerSelf }) {
  const t = useT();
  if (me) return me.bet && me.bet.amount > 0 ? <p className="wager-badge">🎲 {t('wager_at_stake', { n: me.bet.amount })}</p> : <p className="muted">🎲 {t('wager_no_bet')}</p>;
  return <p className="wager-badge">🎲 {w.won !== null ? t(w.mode === 'share' ? 'wager_won_n' : 'wager_won_n_max', { n: w.won, allIn: w.allIn }) : t(w.mode === 'share' ? 'wager_all_in_n' : 'wager_max_n', { n: w.allIn })}</p>;
}

/** A question about a player: "😈 Nobody got it! Ana fooled 9: +900", or how many fell for it. */
export function FooledBanner({ f }: { f: { name: string; points: number; fooled: number; right?: number } }) {
  const t = useT();
  return <p className="fooled-banner">😈 {t(f.right ? 'reveal_fooled_some' : 'reveal_fooled', { name: f.name, n: f.fooled, points: f.points })}</p>;
}

/** Most likely to…: "😳 Borja: 6 votes, −100" (ties: all of them). */
export function ShamedBanner({ s }: { s: { names: string[]; votes: number; points: number } }) {
  const t = useT();
  return <p className="shame-banner">😳 {t('reveal_shamed', { names: s.names.join(', '), n: s.votes, points: s.points })}</p>;
}
