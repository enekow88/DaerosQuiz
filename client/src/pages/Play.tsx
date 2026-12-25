import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { SILENCE_MS, STREAK_FLAME, fooledMany, type LiveErrorCode, type PlayerSelf, type PublicGameState } from '../../../shared/protocol';
import type { Answer } from '../../../shared/questionTypes';
import { mediaUrl } from '../media';
import { LiveReveal } from '../live/Reveal';
import { useForcedLang, useT } from '../i18n';
import { RestScreen } from '../live/Rest';
import { DealPhone, JourneyPhone, Where } from '../live/Journey';
import { PartyHeading, useParts } from '../live/Party';
import { CountUp, Countdown, Flame, Leaderboard, Podium, QuestionCountdown, QuestionHeader, QuestionImage, Smartest, livesFor } from '../live/components';
import { livePlay, questionClock } from '../live/clock';
import { AnswerInput, LockedAnswer, MyResult, headerShowsImage, lockedTitle, showsCorrect } from '../live/types';
import { AwardCard, AwardList, PersonalCard } from '../live/Awards';
import { ReactionBar, ReactionLayer } from '../live/Reactions';
import { FooledBanner, ShamedBanner, WagerBadge, WagerScreen } from '../live/Wager';
import { DuelPhone, DuelPoint, DuelScore, DuelWatch, duelSideOf } from '../live/Duel';
import { Hearts } from '../live/Arcade';
import { PIT, pitBackAt, pitOrder } from '../live/broadcast';
import { useStayPut } from '../live/useStayPut';
import { sleepyPhone, useWakeLock } from '../live/useWakeLock';
import { useAvatars } from '../live/useAvatars';
import { AvatarFigure, AvatarsReady } from '../live/Avatar';
import { ACK_TIMEOUT_MS, checkSocket, clientId, reconnectSocket, savedPin, serverNow, setSavedPin, socket, syncClock } from '../socket';

/** A step the server takes by itself is this late before the phone asks what happened, and then this often. */
const STALE_AFTER_MS = 2500;
const STALE_RETRY_MS = 5000;
const REJOIN_TIMEOUT_MS = 5000;

/** The player's phone: rejoins on every (re)connect and renders the current phase. */
export function Play() {
  const t = useT();
  const navigate = useNavigate();
  const pin = savedPin();
  const [game, setGame] = useState<PublicGameState | null>(null);
  const [me, setMe] = useState<PlayerSelf | null>(null);
  // The lunch game's drawn people (only a game with an avatar pack has any).
  const avatars = useAvatars(game ? (pin ?? undefined) : undefined);
  const [fatal, setFatal] = useState<LiveErrorCode | 'kicked' | null>(null);
  const resync = useRef(() => {});
  useWakeLock();
  const triedToLeave = useStayPut(!!game && !!me && !fatal && game.phase !== 'ended');
  useForcedLang(game?.language);

  useEffect(() => {
    if (!pin) return;
    const onState = (s: PublicGameState) => {
      syncClock(s.serverNow);
      setGame(s);
    };
    const onKicked = () => {
      setSavedPin(null);
      setFatal('kicked');
    };
    // Also how a phone that fell behind asks for the game as it is now.
    const rejoin = () => {
      socket.timeout(REJOIN_TIMEOUT_MS).emit('player:rejoin', { pin, clientId: clientId() }, (err, r) => {
        // No answer: the socket is dead, however it looks. A new one rejoins.
        if (err) return reconnectSocket();
        if (r.ok) return;
        if (r.error === 'game_not_found' || r.error === 'not_in_game' || r.error === 'kicked') setSavedPin(null);
        setFatal(r.error);
      });
    };
    resync.current = rejoin;
    socket.on('game:state', onState);
    socket.on('game:you', setMe);
    socket.on('game:kicked', onKicked);
    socket.on('connect', rejoin);
    if (socket.connected) rejoin();
    return () => {
      resync.current = () => {};
      socket.off('game:state', onState);
      socket.off('game:you', setMe);
      socket.off('game:kicked', onKicked);
      socket.off('connect', rejoin);
    };
  }, [pin]);

  // The server moves on by itself when the reading time, the answer time or
  // the betting time runs out. If this phone hasn't heard a few seconds later,
  // it missed it (it was locked, or its connection died quietly): ask again
  // rather than sit on an old screen until the player reloads the page.
  const due = !game || game.paused ? null : game.phase === 'intro' ? game.introEndsAt : game.phase === 'open' ? game.closesAt : game.phase === 'wager' ? (game.wager?.endsAt ?? null) : game.phase === 'duel' ? (game.duel?.endsAt ?? null) : null;
  useEffect(() => {
    if (due === null) return;
    let h = 0;
    const late = () => {
      resync.current();
      h = window.setTimeout(late, STALE_RETRY_MS);
    };
    h = window.setTimeout(late, Math.max(0, due - serverNow()) + STALE_AFTER_MS);
    return () => clearTimeout(h);
  }, [due, game?.phase, game?.questionIndex, game?.duel?.stage]);

  // And in any phase: the server repeats itself every few seconds. Silence means the line is dead.
  useEffect(() => {
    if (!pin || !game || fatal) return;
    let h = 0;
    const quiet = () => {
      resync.current();
      h = window.setTimeout(quiet, SILENCE_MS);
    };
    h = window.setTimeout(quiet, SILENCE_MS);
    return () => clearTimeout(h);
  }, [pin, game, fatal]);

  if (!pin && !fatal) return <Navigate to="/" replace />;

  const leave = () => {
    // Mid-game a stray tap shouldn't throw anyone out.
    if (game && game.phase !== 'lobby' && game.phase !== 'ended' && !window.confirm(t('leave_confirm'))) return;
    socket.emit('player:leave');
    setSavedPin(null);
    navigate('/');
  };

  if (fatal) {
    return (
      <section className="card center">
        <h2>{t(fatal === 'kicked' ? 'live_kicked' : 'live_game_gone')}</h2>
        <Link className="button primary" to="/">
          {t('back_home')}
        </Link>
      </section>
    );
  }
  if (!game || !me) return <p className="muted center">{t('loading')}</p>;
  return <AvatarsReady.Provider value={avatars}>{triedToLeave && <div className="banner info center stay-put">{t('stay_put')}</div>}<PlayBody game={game} me={me} leave={leave} /></AvatarsReady.Provider>;
}

/** My own drawn self on my phone (lunch game with an avatar pack; nothing otherwise): never while a question is read. */
function Me({ me, state, then }: { me: PlayerSelf; state: string; then?: string }) {
  return <AvatarFigure who={me.name} state={state} then={then} className="me-fig" />;
}

/** What my figure does at a reveal: like mine on the big screen. */
function myRevealState(r: PlayerSelf['lastResult'], fooledMe: boolean): string {
  if (!r) return 'sinrespuesta';
  if (r.subject) return fooledMe ? 'engano' : r.subject.bonus > 0 ? 'parcial' : 'fallo';
  if (r.shamed != null) return 'verguenza';
  if (r.wager) return r.wager.delta > 0 ? 'gana' : r.wager.delta < 0 ? 'pierde' : 'suelo';
  if (!r.answered) return 'sinrespuesta';
  return r.fraction >= 1 ? 'acierto' : r.fraction > 0 ? 'parcial' : 'fallo';
}

/** How long a result is the big screen's alone. */
const TV_FIRST_MS = 3000;
/** Over the lava: a moment after the big screen has shown it. */
const AFTER_PIT_MS = 500;

/** The big screen's moments: what happens there is seen there first, by everyone together. Null: nothing being told. */
function tvMoment(g: PublicGameState): string | null {
  switch (g.phase) {
    case 'reveal':
    case 'leaderboard':
    case 'podium':
      return `${g.phase}-${g.questionIndex}`;
    case 'awards':
      return `awards-${g.awardIndex}`;
    case 'duel':
      return g.duel?.stage === 'result' ? `duel-${g.duel.number}` : null;
    case 'survival':
      return g.survival?.stage === 'result' ? 'champion' : null;
    default:
      return null;
  }
}

/** How long the big screen takes to tell this one: over the lava, until it's my turn to fall (or everybody's fallen). */
function tvFirstMs(g: PublicGameState, playerId: string): number {
  if (g.phase !== 'reveal' || !g.survival) return TV_FIRST_MS;
  const people = pitOrder(g.survival);
  const losers = people.filter((p) => p.lost > 0);
  const turn = losers.findIndex((p) => p.playerId === playerId);
  if (turn >= 0) return PIT.hit + turn * PIT.each + AFTER_PIT_MS;
  const backs = people.filter((p) => p.back);
  const back = backs.findIndex((p) => p.playerId === playerId);
  return pitBackAt(losers.length) + Math.max(0, back) * PIT.back + AFTER_PIT_MS;
}

/** The lunch game: true while the big screen is telling something this phone mustn't give away. */
function useTvFirst(g: PublicGameState, playerId: string): boolean {
  const party = useContext(AvatarsReady);
  const moment = party ? tvMoment(g) : null;
  const [told, setTold] = useState<string | null>(null);
  useEffect(() => {
    if (!moment) return;
    const id = window.setTimeout(() => setTold(moment), tvFirstMs(g, playerId));
    return () => clearTimeout(id);
    // Once per moment, however often the game's state arrives meanwhile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moment, playerId]);
  // The podium goes at Fabio and Luciana's pace: all of it.
  return moment !== null && (told !== moment || g.phase === 'podium');
}

/** Eyes up: nothing to read here. */
function LookUp({ children }: { children?: ReactNode }) {
  const t = useT();
  return (
    <section className="card center look-up">
      <p className="look-up-eyes" aria-hidden="true">👀</p>
      <h2>{t('look_up')}</h2>
      {children}
    </section>
  );
}

function PlayBody({ game, me, leave }: { game: PublicGameState; me: PlayerSelf; leave: () => void }) {
  const t = useT();
  const held = useTvFirst(game, me.playerId);
  // The score in the bar would tell too.
  const score = useRef(me.score);
  if (!held) score.current = me.score;

  return (
    <div className="play">
      <div className="play-bar">
        <span>
          <b>{me.name}</b>
        </span>
        <span className="play-score">{t('n_points', { n: score.current })}</span>
        <button className="link" onClick={leave}>
          {t('leave')}
        </button>
      </div>
      {game.paused && <div className="banner info center">⏸ {t(game.restored ? 'live_restored' : 'live_paused')}</div>}
      {held && game.phase !== 'awards' ? <LookUp /> : <PlayerPhase game={game} me={me} held={held} />}
      {game.reactions && !held && <ReactionBar />}
      <ReactionLayer max={14} />
    </div>
  );
}

/** A player's screen for this moment (the big screen's tutorial shows it too, with a made-up game). */
export function PlayerPhase({ game, me, held = false }: { game: PublicGameState; me: PlayerSelf; held?: boolean }) {
  const t = useT();
  const party = useContext(AvatarsReady);
  const q = game.question;
  // A duel's question: only its two answer; the others watch.
  const duel = game.duel;
  // …unless the others play along (watchBonus): then they answer like anyone.
  const watching = !!duel && duelSideOf(duel, me.playerId) === null && !duel.watchBonus;
  const alongside = !!duel && duelSideOf(duel, me.playerId) === null && duel.watchBonus > 0;

  // The radio's intruder: every phone loses the signal until he's gone.
  if (game.interrupted)
    return (
      <section className="card center static-phone">
        <h2>{t('static_title')}</h2>
        <p>{t('static_phone')}</p>
      </section>
    );

  switch (game.phase) {
    case 'lobby':
      // The opening film is on: nothing to see here.
      if (game.film)
        return (
          <LookUp>
            <p className="muted">{t('film_phone')}</p>
          </LookUp>
        );
      return (
        <section className="card center">
          <Me me={me} state="llega" then="espera" />
          <h2>{t('live_youre_in', { name: me.name })}</h2>
          <p className="muted">{t('live_wait_start')}</p>
          <p className="hint">{t('live_come_back')}</p>
          <p className="big-number">{game.playerCount}</p>
          <p className="muted">{t('live_players_joined')}</p>
          {sleepyPhone() && <p className="stay-awake">🔓 {t(`stay_awake_${sleepyPhone()!}`)}</p>}
        </section>
      );

    case 'wager':
      // No figure here: the bet screen is long already and its buttons must stay in reach.
      return game.wager ? <WagerScreen game={game} me={me} /> : null;

    case 'intro':
      return (
        <section className="card center">
          {duel && <DuelScore d={duel} />}
          {q && <Heading q={q} index={game.questionIndex} count={game.questionCount} clock={game} survival={game.survival} where={game.journey ? <Where j={game.journey} duel={!!game.duel} /> : undefined} />}
          <SurvivalMe game={game} me={me} />
          <p className="muted">
            {watching && duel
              ? t('duel_watch', { a: duel.a?.name ?? '', b: duel.b?.name ?? '' })
              : alongside && duel
                ? t('duel_watch_play', { a: duel.a?.name ?? '', b: duel.b?.name ?? '', n: duel.watchBonus })
                : t('live_get_ready')}
          </p>
          {game.wager && <WagerBadge w={game.wager} me={me} />}
          {me.comeback && <p className="comeback">💪 {t('live_comeback_on')}</p>}
          {game.reading ? <p className="reading">🎙️ {t('reading_aloud')}</p> : game.introEndsAt && <Countdown endsAt={game.introEndsAt} totalMs={game.readMs} pausedAt={game.pausedAt} />}
        </section>
      );

    case 'open':
      if (duel && watching) return <DuelWatch d={duel} />;
      return q ? (
        <>
          {duel && <DuelScore d={duel} />}
          <SurvivalMe game={game} me={me} />
          <AnswerScreen game={game} me={me} />
        </>
      ) : null;

    case 'reveal':
      if (duel && watching) {
        return (
          <section className="card center">
            <DuelScore d={duel} />
            <DuelPoint d={duel} />
            {q && game.reveal && <MyResult q={q} solution={game.reveal.solution} summary={game.reveal.summary} answer={null} />}
          </section>
        );
      }
      return (
        <>
          {duel && <DuelScore d={duel} />}
          {duel && <DuelPoint d={duel} />}
          <SurvivalVerdict me={me} next={game.survival?.suddenNext} />
          <RevealScreen game={game} me={me} />
        </>
      );

    case 'duel':
      return duel ? <DuelPhone key={`${duel.number}-${duel.stage}`} game={game} me={me} /> : null;

    case 'deal':
      return game.deal ? <DealPhone d={game.deal} me={me} /> : null;

    case 'rest':
      return <RestScreen g={game} />;

    case 'map':
      return game.journey ? <JourneyPhone j={game.journey} /> : null;

    case 'survival':
      return <SurvivalPhone game={game} me={me} />;

    case 'leaderboard':
      return (
        <section className="card center">
          <p className="hint">{t('live_your_rank')}</p>
          <p className="big-number">#{me.rank}</p>
          <p>{t('n_points', { n: me.score })}</p>
          {me.ahead && !party && <p className="muted">{t('live_behind', { gap: me.ahead.gap, name: me.ahead.name })}</p>}
          {game.survivalLives && <p className="lb-lives-now">{t('lb_lives_now', { hearts: '❤️'.repeat(livesFor(game.survivalLives, me.rank)) })}</p>}
          {/* The lunch game: the list is on the big screen, here only mine. */}
          {game.leaderboard && !party && <Leaderboard entries={game.leaderboard.slice(0, 5)} highlight={me.playerId} animate lives={game.survivalLives} />}
        </section>
      );

    case 'podium':
    case 'awards':
    case 'ended':
      return <FinalScreen game={game} me={me} held={held} />;
  }
}

/** The final elimination round on my phone: my lives and the rules (intro), the winner (result). */
function SurvivalPhone({ game, me }: { game: PublicGameState; me: PlayerSelf }) {
  const t = useT();
  const party = useContext(AvatarsReady);
  const s = game.survival;
  if (!s) return null;
  const mine = s.players.find((p) => p.playerId === me.playerId);
  if (s.stage === 'result' && s.winner) {
    const won = s.winner.playerId === me.playerId;
    if (party && !won) return <LookUp />;
    return (
      <section className={`card center verdict verdict-${won ? 'right' : 'none'}`}>
        <h2 className="verdict-title">🏆 {won ? t('survival_you_win') : t('survival_winner_is', { name: s.winner.name })}</h2>
        <p className="big-number">#{me.rank}</p>
        <p className="muted">{t('survival_watch')}</p>
      </section>
    );
  }
  return (
    <section className="card center">
      <h2>{t('survival_phone_title')}</h2>
      {mine && (
        <>
          <p className="hint">{t('survival_phone_lives')}</p>
          <p className="survival-phone-hearts">
            <Hearts lives={mine.lives} start={mine.start} />
          </p>
        </>
      )}
      <p>{t('survival_phone_rules')}</p>
      {s.suddenAfter > 0 && <p className="muted">☠️ {t('survival_sudden_from', { n: s.suddenAfter + 1 })}</p>}
    </section>
  );
}

/** While a question of the final round is on: my lives, or that I'm a ghost now; sudden death. */
function SurvivalMe({ game, me }: { game: PublicGameState; me: PlayerSelf }) {
  const t = useT();
  const s = game.survival;
  const mine = s?.stage === 'play' ? s.players.find((p) => p.playerId === me.playerId) : undefined;
  if (!s || !mine) return null;
  if (mine.outAt !== null)
    return <p className="survival-me ghost">{mine.run === null ? t('survival_ghost') : t('survival_ghost_run', { n: mine.run, of: s.reviveRun, until: s.reviveUntil })}</p>;
  return (
    <p className={`survival-me ${mine.lives === 1 ? 'burning' : ''}`}>
      <Hearts lives={mine.lives} start={mine.start} />
      {mine.lives === 1 && !s.sudden && <span className="survival-sudden"> {t('survival_burning')}</span>}
      {s.sudden && <span className="survival-sudden"> {t('survival_sudden_phone')}</span>}
    </p>
  );
}

/** At a reveal of the final round: what the question did to me. */
function SurvivalVerdict({ me, next }: { me: PlayerSelf; next?: boolean }) {
  const t = useT();
  const r = me.lastResult?.survival;
  // Losing a life is felt: a longer buzz than a plain wrong answer.
  useEffect(() => {
    if (r?.back) navigator.vibrate?.([80, 60, 80, 60, 80, 60, 400]);
    if (r?.lost) navigator.vibrate?.(r.out ? [400, 100, 400, 100, 600] : [250, 80, 250]);
  }, [me.questionIndex, r?.lost, r?.out, r?.back]);
  if (!r) return null;
  const text = r.back
    ? t('survival_back_me')
    : r.ghost
    ? me.lastResult!.fraction === 1
      ? r.run ? t('survival_ghost_on', { n: r.run }) : t('survival_ghost_right')
      : r.run === 0 ? t('survival_ghost_zero') : null
    : r.immune
      ? t('survival_immune_me')
      : r.saved
        ? t('survival_saved_me')
        : r.out
          ? t('survival_out_me')
          : r.lost
            ? t('survival_lost')
            : t('survival_kept');
  if (!text) return null;
  return (
    <p className={`survival-verdict ${r.back ? 'back' : r.out ? 'out' : r.lost ? 'lost' : ''}`}>
      {text} {(!r.ghost || r.back) && !r.out && <Hearts lives={r.lives} start={r.lives + r.lost} broke={r.lost} />}
      {next && r.lives > 0 && <span className="sudden-next">{t('survival_sudden_next')}</span>}
    </p>
  );
}

/** Podium, then each award as the big screen shows it, with the player's own card throughout. */
function FinalScreen({ game, me, held }: { game: PublicGameState; me: PlayerSelf; held: boolean }) {
  const t = useT();
  const party = useContext(AvatarsReady);
  const awards = game.awards ?? [];
  const current = game.phase === 'awards' ? awards[game.awardIndex] : undefined;
  // The lunch game: podium and awards are on the big screen. Here my numbers and, once it's been told there, an award of mine.
  if (party && game.phase !== 'ended')
    return (
      <section className="card center final-screen">
        {current && !held && current.playerId === me.playerId ? (
          <div className="award-now" key={current.id}>
            <AwardCard award={current} mine />
          </div>
        ) : (
          <h2>👀 {t('look_up')}</h2>
        )}
        {me.card ? <PersonalCard me={me} card={me.card} awards={held ? awards.slice(0, -1) : awards} /> : <p className="big-number">#{me.rank}</p>}
      </section>
    );
  return (
    <section className="card center final-screen">
      <h2>{t('live_final')}</h2>
      {game.phase === 'podium' && game.leaderboard && <Podium entries={game.leaderboard} noScore={game.lastStanding} />}
      {game.phase === 'podium' && game.leaderboard && game.lastStanding && <Smartest entries={game.leaderboard} />}
      {current && (
        <div className="award-now" key={current.id}>
          <p className="hint">{t('award_n_of', { n: game.awardIndex + 1, total: game.awardCount })}</p>
          <AwardCard award={current} mine={current.playerId === me.playerId} />
        </div>
      )}
      {me.card ? <PersonalCard me={me} card={me.card} awards={awards} /> : <p className="big-number">#{me.rank}</p>}
      {game.phase === 'ended' && awards.length > 0 && (
        <>
          <h3>{t('awards_title')}</h3>
          <AwardList awards={awards} highlight={me.playerId} />
        </>
      )}
      <Link className="button" to="/" onClick={() => setSavedPin(null)}>
        {t('back_home')}
      </Link>
    </section>
  );
}

function AnswerScreen({ game, me }: { game: PublicGameState; me: PlayerSelf }) {
  const t = useT();
  const q = game.question!;
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<LiveErrorCode | 'offline' | null>(null);

  // New question → clear the last error.
  useEffect(() => setError(null), [game.questionIndex]);

  // No answer from the server: the buttons come back (they'd stay off for good) and the socket is checked.
  const lost = () => {
    setSending(false);
    setError('offline');
    checkSocket();
  };
  const send = (answer: Answer) => {
    setError(null);
    setSending(true);
    socket.timeout(ACK_TIMEOUT_MS).emit('player:answer', { questionIndex: game.questionIndex, answer }, (err, r) => {
      if (err) return lost();
      setSending(false);
      if (!r.ok) setError(r.error);
    });
  };
  // Buzz in: ask for the turn ("too late" just means someone else was first).
  const buzzIn = () => {
    setError(null);
    setSending(true);
    socket.timeout(ACK_TIMEOUT_MS).emit('player:buzz', { questionIndex: game.questionIndex }, (err, r) => {
      if (err) return lost();
      setSending(false);
      if (!r.ok && r.error !== 'too_late') setError(r.error);
    });
  };
  const clock = questionClock(game);

  // A view of me from the previous question says nothing about this one (yet).
  const fresh = me.questionIndex === game.questionIndex;
  const order = fresh ? me.optionOrder : null;
  if (fresh && me.myAnswer !== null) {
    return (
      <section className="card center">
        <Me me={me} state="respondido" />
        <h2>{t(lockedTitle(q))}</h2>
        <LockedAnswer q={q} answer={me.myAnswer} order={order} />
        {/* Answered already: the picture keeps clearing up, to see if it was right. */}
        {q.reveal && q.image && <LiveReveal image={q.image} reveal={q.reveal} clock={clock} />}
        {game.wager && <WagerBadge w={game.wager} me={me} />}
        <p className="muted">{t('live_answered_count', { n: game.answeredCount, total: game.playerCount })}</p>
      </section>
    );
  }

  return (
    <section className="card answer-screen">
      <Heading q={q} index={game.questionIndex} count={game.questionCount} image={headerShowsImage(q)} clock={clock} survival={game.survival} where={game.journey ? <Where j={game.journey} duel={!!game.duel} /> : undefined} />
      <QuestionCountdown g={game} />
      {me.comeback && <p className="comeback center">💪 {t('live_comeback_on')}</p>}
      {game.wager && <WagerBadge w={game.wager} me={me} />}
      {/* Keyed by question so a half-made answer never carries over. */}
      <AnswerInput key={game.questionIndex} q={q} order={order} disabled={sending || game.paused} send={send} live={{ ...livePlay(game), me: me.playerId, buzzIn }} />
      {error && <p className="field-error center">{t(`live_err_${error}`)}</p>}
    </section>
  );
}

/** What's asked: in the lunch game its kind, who it's about and the question apart (Party.tsx). */
function Heading(props: Parameters<typeof QuestionHeader>[0]) {
  const t = useT();
  const p = useParts(props.q);
  if (!p) return <QuestionHeader {...props} />;
  const s = props.survival;
  return <PartyHeading p={p} where={s?.stage === 'play' ? <>{s.sudden && '☠️ '}{t('survival_question_n', { n: s.number })}</> : (props.where ?? t('question_x_of_y', { x: props.index + 1, y: props.count }))} />;
}

function RevealScreen({ game, me }: { game: PublicGameState; me: PlayerSelf }) {
  const t = useT();
  const r = me.lastResult;
  const q = game.question;
  const verdict = !r?.answered ? 'none' : r.fraction === 1 ? 'right' : r.fraction > 0 ? 'partial' : 'wrong';
  // The question was about me: my answer didn't count, only how many I fooled.
  const mine = r?.subject ?? null;
  // A buzz you can feel without looking (Android; iOS has no vibration API).
  useEffect(() => {
    navigator.vibrate?.(verdict === 'right' ? 80 : verdict === 'partial' ? [50, 60, 50] : [30, 50, 30, 50, 30]);
  }, [game.questionIndex]);
  return (
    <section className={`card center verdict verdict-${mine ? (mine.bonus > 0 ? 'right' : 'none') : verdict}`}>
      <Me me={me} state={myRevealState(r, game.reveal?.fooled?.name === me.name && fooledMany(game.reveal.fooled))} />
      <h2 className="verdict-title">{mine ? `😈 ${t('live_subject_title')}` : t(`live_verdict_${verdict}`)}</h2>
      {mine && <p>{mine.bonus <= 0 ? t('live_subject_caught') : game.reveal?.fooled?.right ? t('live_subject_some', { n: game.reveal.fooled.fooled }) : t('live_subject_fooled')}</p>}
      {/* 0 = named, but the score floor kept everything. */}
      {r?.shamed != null && <p className="shame-banner">😳 {r.shamed > 0 ? t('live_shamed', { n: r.shamed }) : t('live_shamed_floor')}</p>}
      {r && r.points > 0 && (
        <p className="big-number">
          +<CountUp from={0} to={r.points} />
        </p>
      )}
      {/* A wrong buzz can cost points. */}
      {r && r.points < 0 && <p className="big-number lost">−{-r.points}</p>}
      {r && r.streak > 1 && r.fraction === 1 && !game.survival && <p className="streak">{r.streak >= STREAK_FLAME ? <Flame streak={r.streak} text={t('live_streak', { n: r.streak })} /> : t('live_streak', { n: r.streak })}</p>}
      {r && r.comebackBonus > 0 && <p className="comeback">💪 {t('live_comeback_won', { n: r.comebackBonus })}</p>}
      {r?.wager && (
        <p className={`wager-result ${r.wager.delta > 0 ? 'won' : 'lost'}`}>
          🎲 {r.wager.delta > 0 ? t('wager_won', { n: r.wager.delta }) : r.wager.delta < 0 ? t('wager_lost', { n: -r.wager.delta }) : t('wager_lost_floor')}
        </p>
      )}
      {/* A picture reveal: the whole picture, clear. */}
      {q?.reveal && q.image && <img className="live-image" src={mediaUrl(q.image)} alt="" />}
      {/* A covered picture: the cover comes off. */}
      {q?.cover && <QuestionImage q={q} />}
      {/* A mini game has no right answer to show: just how mine went. */}
      {q && showsCorrect(q) && <p className="hint">{t('live_correct_was')}</p>}
      {q && game.reveal && <MyResult q={q} solution={game.reveal.solution} summary={game.reveal.summary} answer={me.questionIndex === game.questionIndex ? me.myAnswer : null} />}
      {game.reveal?.fooled && !mine && <FooledBanner f={game.reveal.fooled} />}
      {game.reveal?.shamed && r?.shamed == null && <ShamedBanner s={game.reveal.shamed} />}
      {game.reveal?.explanation && <p className="explanation">💡 {game.reveal.explanation}</p>}
      <p className="muted">{t('n_points', { n: me.score })}</p>
    </section>
  );
}
