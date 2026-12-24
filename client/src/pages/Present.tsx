import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { HostGameState } from '../../../shared/protocol';
import { ButtonlessWarning, SeatStrip } from '../controllers/SeatStrip';
import { simKey } from '../controllers/keyboard';
import { useControllers, type Controllers } from '../controllers/useControllers';
import { useForcedLang, useT } from '../i18n';
import { Confetti } from '../live/Confetti';
import { Countdown, Leaderboard, PODIUM_WINNER_MS, Podium, QuestionCountdown, QuestionHeader, Smartest } from '../live/components';
import { livePlay, questionClock } from '../live/clock';
import { hidesClock } from '../../../shared/questionTypes';
import { AnswerBoard, headerShowsImage } from '../live/types';
import { AwardCard, AwardList } from '../live/Awards';
import { QrCode } from '../live/QrCode';
import { ReactionLayer } from '../live/Reactions';
import { FooledBanner, ShamedBanner, WagerBadge, WagerHead } from '../live/Wager';
import { DuelArcade, DuelPoint, DuelScore, DuelStage } from '../live/Duel';
import { useAvatars } from '../live/useAvatars';
import { AvatarFigure, AvatarsReady, hasAvatar } from '../live/Avatar';
import { CharacterSelect, Crowd, DuelKO, LavaReveal, LavaScreen, Nickname, RoundBanner, SurvivalBoard, SurvivalScreen } from '../live/Arcade';
import { showsBumper, trackFor } from '../live/broadcast';
import { loadSamples, setTrack, useSamples } from '../live/soundtrack';
import { setSoundOn, sfx, startMusic, stopMusic, unlockAudio, useSound } from '../live/sound';
import { Booth, type BoothHold, type BoothTell } from '../live/Booth';
import { OpeningFilm, useCredits, useOpening } from '../live/Opening';
import { Bumper, kindOf } from '../live/Bumper';
import { Tutorial, TUTORIAL_CHAPTERS, tutorialFits, type TutorialCast } from '../live/Tutorial';
import { joinHost, joinUrl, spacedPin, useHostGame } from '../live/useHostGame';
import { aboutOf, PartyAsk, PartyReveal, PartyStrip, partsOf } from '../live/Party';
import { DealScreen, JourneyMap, JourneyStrip } from '../live/Journey';
import { RestScreen } from '../live/Rest';
import { useWakeLock } from '../live/useWakeLock';
import { serverNow, socket } from '../socket';

const PRESENTER_BOARD_SIZE = 5;
/** Up to this many players the big screen's leaderboard shows everyone (a dinner, a class). */
const SMALL_GAME = 16;
/** A new screen ignores the keys that move the game on for this long. */
const DWELL_MS = 700;
/** The longest a step of the podium waits for the commentators. */
const PODIUM_STEP_MAX_MS = 25_000;
/** …and a page just (re)loaded, for this long: the faces and the radio are still on their way. */
const FIRST_MS = 3500;

const toggleFullscreen = () => {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  else void document.documentElement.requestFullscreen?.().catch(() => {});
};

/**
 * The big screen (projector / TV): question, answers, chart, leaderboard and
 * podium, with sound — and never the correct answer before the reveal. It is
 * an authenticated host screen, so the keyboard can also drive the game for
 * hosts presenting from a single laptop.
 */
export function Present() {
  // The radio's hold on Next: what's being said is heard to the end.
  const boothHold: BoothHold = useRef(null);
  // The rules before the first question (Tutorial.tsx): the chapter on screen and who it names.
  const boothTell: BoothTell = useRef(null);
  const [tuto, setTuto] = useState<{ n: number; turn: number; cast: TutorialCast[] } | null>(null);
  const { pin = '' } = useParams();
  const t = useT();
  const { g, error } = useHostGame(pin);
  useForcedLang(g?.language);
  const sound = useSound();
  const pads = useControllers(g, pin);
  // The lunch game's drawn avatars, when the quiz has a pack (the duel's arcade VS).
  const avatars = useAvatars(g ? pin : undefined);
  useWakeLock();
  // The podium at the commentators' pace (null: they aren't telling it, it goes on a clock). Never stuck: a step they don't get to comes anyway.
  const [podium, setPodium] = useState<number | null>(null);
  useEffect(() => {
    if (g?.phase !== 'podium') setPodium(null);
  }, [g?.phase]);
  useEffect(() => {
    if (podium === null || podium >= 3) return;
    const id = window.setTimeout(() => setPodium(3), PODIUM_STEP_MAX_MS);
    return () => clearTimeout(id);
  }, [podium]);
  // The lunch game's opening film (Opening.tsx), when its pack has one: once everyone is in, before the booth's first word.
  const opening = useOpening(pin, g, !!avatars);
  const credits = useCredits(pin, g, !!avatars);
  // The lunch game: each new question comes in with its bumper (Bumper.tsx); not on the screen we arrive at.
  const [bump, setBump] = useState<string | null>(null);
  const seenScreen = useRef<{ phase: HostGameState['phase']; questionIndex: number } | null>(null);
  // Before the new screen is painted: it never shows for a moment before its bumper.
  useLayoutEffect(() => {
    if (!g) return;
    const prev = seenScreen.current;
    seenScreen.current = { phase: g.phase, questionIndex: g.questionIndex };
    if (avatars && showsBumper(prev, g)) setBump(`${g.phase}-${g.questionIndex}`);
    else if (prev && (prev.phase !== g.phase || prev.questionIndex !== g.questionIndex)) setBump(null);
  }, [g?.phase, g?.questionIndex, avatars]); // eslint-disable-line react-hooks/exhaustive-deps
  const filming = (opening.state === 'playing' && !!opening.src) || credits.playing;
  // The phones say to look up meanwhile (said again after a reconnection, once this screen is the host again).
  useEffect(() => {
    if (g?.phase !== 'lobby' && !filming) return;
    socket.emit('host:film', { on: filming });
    if (!filming) return;
    let id = 0;
    const again = () => {
      clearTimeout(id);
      id = window.setTimeout(() => socket.emit('host:film', { on: true }), 800);
    };
    socket.on('connect', again);
    return () => {
      clearTimeout(id);
      socket.off('connect', again);
    };
  }, [filming]);
  usePresenterSounds(g, sound.on && !sound.blocked && !filming, podium, avatars ? pin : undefined);
  // The lunch game's radio broadcast (only with an avatar pack that has it): N switches it off and on.
  const [radio, setRadio] = useState(() => {
    try {
      return localStorage.getItem('daerosquiz.radio') !== 'off';
    } catch {
      return true;
    }
  });
  const toggleRadio = () =>
    setRadio((on) => {
      try {
        localStorage.setItem('daerosquiz.radio', on ? 'off' : 'on');
      } catch {
        /* not remembered */
      }
      return !on;
    });

  // Browsers only start audio after a gesture: the first click or key anywhere unlocks it.
  useEffect(() => {
    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', unlockAudio);
    return () => {
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
  }, []);

  // A finger that stays on the key, or presses twice, must not run through the game: the screen has to have been
  // there a moment, and to cut a running clock short it takes a second press.
  const since = useRef({ screen: '', at: 0 });
  const born = useRef(0);
  if (g && !born.current) born.current = Date.now();
  const woken = useRef(false);
  const [armed, setArmed] = useState(0);
  const screen = g ? `${g.phase}|${g.questionIndex}|${g.duel?.stage ?? ''}|${g.survival?.stage ?? ''}|${g.awardIndex}` : '';
  if (since.current.screen !== screen) since.current = { screen, at: Date.now() };
  useEffect(() => setArmed(0), [screen]);
  useEffect(() => {
    if (!armed) return;
    const id = window.setTimeout(() => setArmed(0), 2500);
    return () => clearTimeout(id);
  }, [armed]);
  // T twice: this phase ends with what's on screen (for when the table flags).
  const [cutting, setCutting] = useState(false);
  // Only a new phase forgets the first press: a screen that changes in between must not swallow it.
  useEffect(() => setCutting(false), [g?.journey?.phase]);
  useEffect(() => {
    if (!cutting) return;
    const id = window.setTimeout(() => setCutting(false), 4000);
    return () => clearTimeout(id);
  }, [cutting]);
  // Closing the tab in the middle of the game asks first.
  const playing = !!g && g.phase !== 'lobby' && g.phase !== 'ended';
  useEffect(() => {
    if (!playing) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [playing]);

  // Keyboard: Space/→/Enter next, P pause, F full screen, M sound; ↑ / ↓ judge a spoken answer (Buzz in).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || !g) return;
      if (e.repeat) return e.preventDefault();
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && g.buzz && g.question?.buzz?.judged) {
        e.preventDefault();
        return judge(g, e.key === 'ArrowUp');
      }
      // With simulated controllers, the letter and number keys are theirs (useControllers).
      if (pads.on && pads.source === 'keyboard' && simKey(e.code)) return;
      const k = e.key.toLowerCase();
      // The opening film: I starts it (whoever is missing) or cuts it short; nothing else moves meanwhile.
      if (k === 'i' && g.phase === 'lobby' && (opening.state === 'ready' || opening.state === 'playing')) return opening.toggle();
      if (k === 'c' && (credits.playing || g.phase === 'ended')) return credits.toggle();
      if (filming && k !== 'f' && k !== 'm') return e.preventDefault();
      // The intruder is heard to the end: only the buttons at the top can silence him.
      if (g.interrupted && ['n', 'm', 'p', 't'].includes(k)) return;
      if (k === ' ' || k === 'arrowright' || k === 'enter') {
        e.preventDefault();
        // The browser gives no sound until a key is pressed: the first one only does that (once: with no sound at
        // all the game goes on), or it would start without its tutorial, or skip what the radio was about to say.
        if (sound.on && sound.blocked && !woken.current) {
          woken.current = true;
          return;
        }
        // Paused (by P, or after a restart): the same key the host always presses carries on.
        if (g.paused) return socket.emit('host:pause', { paused: false });
        if (g.phase === 'ended' || (g.phase === 'lobby' && g.playerCount === 0)) return;
        if (g.phase !== 'lobby' && Date.now() - since.current.at < DWELL_MS) return;
        if (Date.now() - born.current < FIRST_MS) return;
        const clock = g.phase === 'open' || g.phase === 'wager' || (g.phase === 'intro' && !g.reading) || (g.phase === 'duel' && (g.duel?.stage === 'pick' || g.duel?.stage === 'vs'));
        if (clock && !armed) return setArmed(Date.now());
        setArmed(0);
        // A break can't be skipped (the server wouldn't either).
        if (g.phase === 'rest' && g.rest && serverNow() < g.rest.endsAt) return;
        const begin = () => socket.emit('host:start', () => {});
        // The tutorial first, when the radio has it: a chapter at a time (on its own, or with this key).
        const chapter = (n: number): boolean => {
          const cast = boothTell.current?.(
            n,
            () => {
              if (n < TUTORIAL_CHAPTERS) chapter(n + 1);
            },
            (turn) => setTuto((x) => (x?.n === n ? { ...x, turn } : x)),
          );
          if (!cast) return false;
          setTuto({ n, turn: 0, cast });
          return true;
        };
        const finish = () => {
          boothTell.current?.(null);
          begin();
        };
        if (g.phase === 'lobby' && tuto) {
          if (tuto.n >= TUTORIAL_CHAPTERS || !chapter(tuto.n + 1)) finish();
          return;
        }
        const go =
          g.phase === 'lobby'
            ? () => {
                if (!tutorialFits(g) || !chapter(1)) begin();
              }
            : () => socket.emit('host:next', { phase: g.phase, questionIndex: g.questionIndex }, () => {});
        // Fabio and Luciana on the air: the game goes on when they're done.
        if (!boothHold.current?.(go)) go();
      } else if (k === 'escape' && tuto && g.phase === 'lobby') {
        boothTell.current?.(null);
        socket.emit('host:start', () => {});
      } else if (k === 't') {
        if (!g.journey || g.journey.phase === 3 || g.journey.ending) return;
        if (!cutting) return setCutting(true);
        setCutting(false);
        socket.emit('host:endPhase', () => {});
      } else if (k === 'p' && g.phase !== 'lobby' && g.phase !== 'ended') socket.emit('host:pause', { paused: !g.paused });
      else if (k === 'f') toggleFullscreen();
      else if (k === 'm') setSoundOn(!sound.on);
      else if (k === 'n' && avatars && g.phase !== 'rest') toggleRadio(); // a break is heard to the end
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [g, sound.on, sound.blocked, pads.on, pads.source, avatars, tuto, armed, cutting, opening.state, filming, credits.playing, credits.src]);

  if (error) {
    return (
      <section className="card center present-error">
        <h2>{t(`live_err_${error}`)}</h2>
        <Link className="button" to="/host">
          {t('back_to_quizzes')}
        </Link>
      </section>
    );
  }
  if (!g) return <p className="muted center">{t('loading')}</p>;

  // Header buttons drop focus after a click so Space doesn't press them again.
  const blurAfter = (fn: () => void) => (e: MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    fn();
  };
  const over = g.phase === 'podium' || g.phase === 'awards' || g.phase === 'ended';

  return (
    <div className={`present phase-${g.phase} ${avatars ? `arcade kind-${kindOf(g) ?? 'none'}` : ''}`}>
      <header className="present-bar">
        <span className="present-title">{g.title || t('untitled')}</span>
        {g.phase !== 'lobby' && !over && (
          <span className="present-join">
            {joinHost()} · {t('live_pin')} <b>{spacedPin(g.pin)}</b>
          </span>
        )}
        <span className="present-tools">
          <span>👥 {g.playerCount}</span>
          {pads.on && g.phase !== 'lobby' && !over && (
            <button className="ghost" onClick={blurAfter(() => socket.emit('host:pause', { paused: !g.paused }))} title={g.paused ? t('live_resume') : t('live_pause')} aria-label={g.paused ? t('live_resume') : t('live_pause')}>
              {g.paused ? '▶' : '⏸'}
            </button>
          )}
          <button className="ghost" onClick={blurAfter(() => pads.setOn(!pads.on))} title={t('controllers_hint')} aria-label={t('controllers')} aria-pressed={pads.on}>
            🎮
          </button>
          <button className="ghost" onClick={blurAfter(() => setSoundOn(!sound.on))} title={t('sound')} aria-label={t('sound')} aria-pressed={sound.on}>
            {sound.on ? '🔊' : '🔇'}
          </button>
          {avatars && (
            <button className="ghost" onClick={blurAfter(toggleRadio)} title={t('present_radio')} aria-label={t('present_radio')} aria-pressed={radio}>
              {radio ? '📻' : '🔕'}
            </button>
          )}
          <button className="ghost" onClick={blurAfter(toggleFullscreen)} title={t('fullscreen')} aria-label={t('fullscreen')}>
            ⛶
          </button>
        </span>
      </header>

      {armed > 0 && <div className="booth-hold press-again">{t('present_again')}</div>}
      {cutting && g.journey && <div className="booth-hold press-again cutting">{t('present_cut_again', { n: g.journey.phase })}</div>}
      {g.journey?.ending && <div className="phase-ending">🏁 {t(['map', 'rest', 'deal'].includes(g.phase) ? 'phase_ending_next' : g.phase === 'duel' || g.duel ? 'phase_ending_duel' : ['wager', 'intro', 'open'].includes(g.phase) ? 'phase_ending_this' : 'phase_ending_lives')}</div>}
      {/* Keyed by phase + question (+ award) so each step replays its entry animation. */}
      <main className="present-stage" key={`${g.phase}-${g.questionIndex}-${g.awardIndex}-${g.duel?.stage ?? ''}-${g.survival?.stage ?? ''}`}>
        <AvatarsReady.Provider value={avatars}>
          {tuto && g.phase === 'lobby' ? <Tutorial n={tuto.n} turn={tuto.turn} cast={tuto.cast} g={g} /> : <Stage g={g} pads={pads} avatars={avatars} sound={sound.on} podium={podium} />}
        </AvatarsReady.Provider>
      </main>
      {/* Outside the keyed stage: the booth carries on from one screen to the next. */}
      {avatars && (
        <Booth
          g={g}
          pin={pin}
          on={radio && sound.on && !sound.blocked && !filming}
          hold={boothHold}
          tell={boothTell}
          onPodium={setPodium}
          opening={opening.state === 'ready' || opening.state === 'playing' ? 'quiet' : opening.state === 'done' ? 'opened' : undefined}
        />
      )}
      {bump && !filming && <Bumper key={bump} g={g} onDone={() => setBump(null)} />}
      {credits.playing ? <OpeningFilm key="credits" src={credits.src!} onEnd={credits.finish} /> : filming && <OpeningFilm src={opening.src!} onEnd={opening.finish} />}

      {pads.on && !over && <SeatStrip c={pads} g={g} />}

      <footer className="present-foot">
        {sound.on && sound.blocked ? <span className="present-sound-hint">🔈 {t('present_click_sound')}</span> : <span />}
        <span className="hint">{t(pads.on && pads.source === 'keyboard' ? 'present_keys_seats' : 'present_keys')}</span>
      </footer>

      <ReactionLayer max={60} />

      {g.paused && (
        <div className="present-paused" role="status">
          ⏸ {t('live_paused')}
          {g.restored && <p className="hint">{t('live_restored_host')}</p>}
        </div>
      )}
    </div>
  );
}

/** Buzz in, judged: the spoken answer was right or wrong. */
const judge = (g: HostGameState, right: boolean) => socket.emit('host:judge', { questionIndex: g.questionIndex, right }, () => {});

function Stage({ g, pads, avatars, sound, podium }: { g: HostGameState; pads: Controllers; avatars: boolean; sound: boolean; podium: number | null }) {
  const t = useT();
  const q = g.question;

  if (g.phase === 'lobby') {
    // Newest players first, so fresh names pop in where everyone is looking.
    const players = [...g.players].reverse();
    return (
      <div className="present-lobby">
        <div className="present-join-box">
          <div className="present-join-text">
            <p>{t('live_join_at')}</p>
            <p className="join-url">{joinHost()}</p>
            <p className="hint">{t('live_with_pin')}</p>
            <p className="pin-huge">{spacedPin(g.pin)}</p>
          </div>
          <figure className="present-qr">
            <QrCode text={joinUrl(g.pin)} label={t('qr_alt')} />
            <figcaption className="hint">{t('live_scan_to_join')}</figcaption>
          </figure>
        </div>
        {(pads.on || g.players.some((p) => p.seat !== null)) && <ButtonlessWarning g={g} />}
        {avatars && g.roster ? (
          <CharacterSelect g={g} />
        ) : players.length ? (
          <ul className={`name-chips ${avatars ? 'with-figs' : ''}`}>
            {players.map((p) => (
              <li key={p.id} className={p.connected ? '' : 'away'}>
                {/* Each one arrives on the big screen ("¡KAIXO!") and waits; away = asleep. */}
                <AvatarFigure who={p.name} state={p.connected ? 'llega' : 'ausente'} then={p.connected ? 'espera' : undefined} />
                <span>
                  {p.seat !== null && '🎮 '}
                  {p.name}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted center">{t('live_waiting_players')}</p>
        )}
      </div>
    );
  }

  if (g.phase === 'wager' && g.wager) {
    return (
      <div className="present-wager">
        <WagerHead game={g} w={g.wager} where={g.journey ? <JourneyStrip g={g} /> : undefined} />
        <p className="present-answered">{t('wager_decided', { n: g.wager.decided, total: g.playerCount })}</p>
        <WagerBadge w={g.wager} />
        {avatars && <Crowd g={g} />}
      </div>
    );
  }

  if (g.phase === 'duel' && g.duel?.stage === 'vs' && avatars) return <DuelArcade d={g.duel} />;
  if (g.phase === 'duel' && g.duel?.stage === 'result' && avatars) return <DuelKO d={g.duel} />;
  if (g.phase === 'duel' && g.duel)
    return (
      <Fit className="present-duel">
        <DuelStage g={g} />
      </Fit>
    );

  if (g.phase === 'survival' && g.survival) return avatars ? <LavaScreen s={g.survival} sound={sound} /> : <SurvivalScreen s={g.survival} />;

  if ((g.phase === 'intro' || g.phase === 'open' || g.phase === 'reveal') && q) {
    const reveal = g.phase === 'reveal';
    // Who answers: a duel's two, otherwise everyone (in the final round the ghosts answer too).
    const total = g.duel && !g.duel.watchBonus ? 2 : g.playerCount;
    // The final round with avatars: after the answer the camera comes down to the lava pit.
    const pit = reveal && !!g.survival && avatars;
    // The lunch game: one thing at a time, always in the same place.
    const parts = avatars ? partsOf(q, (n) => hasAvatar(true, n)) : null;
    const about = parts && reveal ? aboutOf(g, parts, (n) => hasAvatar(true, n)) : [];
    if (parts)
      return (
        <>
          {pit && <LavaReveal s={g.survival!} sound={sound} />}
          <PartyStrip g={g} p={parts} />
          {reveal ? (
            <>
              <PartyReveal g={g} p={parts} about={about} />
              {!g.survival && <Crowd g={g} about={about} />}
            </>
          ) : (
            <Fit className="present-question party-ask">
              <PartyAsk g={g} p={parts} />
            </Fit>
          )}
        </>
      );
    return (
      <>
      {pit && <LavaReveal s={g.survival!} sound={sound} />}
      <Fit className={`present-question ${pit ? 'pit-shrink' : ''}`}>
        {avatars && g.phase === 'intro' && <RoundBanner g={g} />}
        {g.duel && <DuelScore d={g.duel} />}
        <QuestionHeader q={q} index={g.questionIndex} count={g.questionCount} image={g.phase === 'intro' || headerShowsImage(q)} clock={questionClock(g)} survival={g.survival} where={g.journey ? <JourneyStrip g={g} /> : undefined} />
        {g.wager && <WagerBadge w={g.wager} />}
        {g.phase === 'intro' && g.introEndsAt && (g.reading ? <p className="reading">🎙️ {t('reading_aloud')}</p> : <Countdown endsAt={g.introEndsAt} totalMs={g.readMs} pausedAt={g.pausedAt} />)}
        <QuestionCountdown g={g} />
        {g.phase !== 'intro' && (
          <>
            {/* Host state carries the solution: the big screen only ever shows it through the reveal. */}
            {/* Never what's right: the presenter's judge buttons carry no answer. */}
            <AnswerBoard q={q} reveal={reveal ? g.reveal : null} peek={null} variant="present" live={{ ...livePlay(g), judge: { onJudge: (right) => judge(g, right), keys: true } }} />
            <p className="present-answered">{t('live_answered_count', { n: reveal ? (g.reveal?.answered ?? 0) : g.answeredCount, total })}</p>
          </>
        )}
        {reveal && g.duel && <DuelPoint d={g.duel} />}
        {reveal && g.survival && !avatars && <SurvivalBoard s={g.survival} />}
        {reveal && g.reveal?.fooled && <FooledBanner f={g.reveal.fooled} />}
        {reveal && g.reveal?.shamed && <ShamedBanner s={g.reveal.shamed} />}
        {reveal && g.reveal?.explanation && <p className="explanation">💡 {g.reveal.explanation}</p>}
        {/* Everyone along the bottom (the final round has its own lava pit instead). */}
        {avatars && !g.survival && <Crowd g={g} />}
      </Fit>
      </>
    );
  }

  if (g.phase === 'deal' && g.deal) return <DealScreen d={g.deal} />;
  if (g.phase === 'rest') return <RestScreen g={g} big />;
  if (g.phase === 'map' && g.journey) return <JourneyMap g={g} />;

  if (g.phase === 'leaderboard') {
    return (
      <Fit className="present-board" min={0.6}>
        <h2>{t('live_leaderboard')}</h2>
        <Leaderboard entries={(g.leaderboard ?? []).slice(0, g.players.length <= SMALL_GAME ? SMALL_GAME : PRESENTER_BOARD_SIZE)} animate lives={g.survivalLives} />
      </Fit>
    );
  }

  const award = g.phase === 'awards' ? g.awards?.[g.awardIndex] : undefined;
  if (award) {
    return (
      <div className="present-award">
        <p className="hint">{t('award_n_of', { n: g.awardIndex + 1, total: g.awardCount })}</p>
        <div className="present-award-row">
          <div className="award-hero">
            <AvatarFigure who={award.winner} state="premio" className="award-fig" />
            {avatars && <Nickname who={award.winner} />}
          </div>
          <AwardCard award={award} />
        </div>
      </div>
    );
  }

  // Podium (staged reveal + confetti), then "ended" shows the same results at rest.
  const board = g.leaderboard ?? [];
  const staged = g.phase === 'podium';
  return (
    <Fit className="present-podium" min={0.6}>
      <h2>{g.phase === 'ended' ? t('present_thanks') : t('live_final')}</h2>
      <Podium entries={board} staged={staged} step={staged ? podium : null} noScore={g.lastStanding} />
      {/* The rest of the places were on the podium screen: at the end the awards take their room. */}
      {(board.length > 3 || g.lastStanding) && g.phase !== 'ended' && (
        <div className={`after-podium ${staged ? (podium === null ? 'staged' : podium < 3 ? 'wait' : '') : ''}`}>
          {g.lastStanding && <Smartest entries={board} />}
          {board.length > 3 && <Leaderboard entries={board.slice(3)} noScore={g.lastStanding} />}
        </div>
      )}
      {g.phase === 'ended' && ((g.awards && g.awards.length > 0) || g.lastStanding) && (
        <div className="present-award-list">
          {g.lastStanding && <Smartest entries={board} />}
          {g.awards && g.awards.length > 0 && <AwardList awards={g.awards} />}
        </div>
      )}
      {staged && (podium === null || podium >= 3) && <Confetti key={podium === null ? 'clock' : 'told'} delayMs={podium === null ? PODIUM_WINNER_MS : 300} />}
    </Fit>
  );
}

/** Sounds for each step of the game, the lobby music and the last-seconds ticks. */
function usePresenterSounds(g: HostGameState | null, audible: boolean, podium: number | null, samplesPin?: string): void {
  const prev = useRef<{ phase: string; duel?: string; q: number; award: number; players: number; buzz: number | null } | null>(null);
  const fanfare = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!g) return;
    const p = prev.current;
    prev.current = { phase: g.phase, duel: g.duel?.stage, q: g.questionIndex, award: g.awardIndex, players: g.playerCount, buzz: g.buzz?.at ?? null };
    if (!p) return; // nothing plays for the state we arrive in
    if (g.phase === 'lobby' && g.playerCount > p.players) sfx.join();
    // Buzz in: someone buzzed; a turn ended and the question goes on (it was wrong).
    if (g.buzz && g.buzz.at !== p.buzz) sfx.buzz();
    else if (!g.buzz && p.buzz !== null && g.phase === 'open' && p.q === g.questionIndex) sfx.wrong();
    if (g.phase === 'duel' && g.duel && g.duel.stage !== p.duel) {
      if (g.duel.stage === 'vs') sfx.bell();
      else if (g.duel.stage === 'result' && g.duel.winner) sfx.knockout();
    }
    if (p.phase === g.phase && p.q === g.questionIndex && p.award === g.awardIndex) return;
    if (g.phase === 'wager') sfx.chips();
    if (samplesPin && showsBumper({ phase: p.phase as HostGameState['phase'], questionIndex: p.q }, g)) sfx.bumper();
    else if (g.phase === 'wager' || g.phase === 'intro') sfx.question();
    else if (g.phase === 'open') sfx.open();
    else if (g.phase === 'reveal') {
      sfx.reveal();
      if (!g.survival && !g.duel && g.players.length > 1 && !g.players.some((x) => x.fraction === 1)) sfx.whistles();
    } else if (g.phase === 'leaderboard' || g.phase === 'map') sfx.leaderboard();
    else if (g.phase === 'deal') sfx.fanfare();
    else if (g.phase === 'rest') sfx.drinks();
    else if (g.phase === 'podium') fanfare.current = window.setTimeout(() => {
      sfx.fanfare();
      sfx.irrintzi();
    }, PODIUM_WINNER_MS);
    else if (g.phase === 'awards') sfx.reveal();
    else if (g.phase === 'duel') sfx.question();
    else if (g.phase === 'survival') {
      if (g.survival?.stage === 'result') sfx.fanfare();
      else sfx.question();
    }
  }, [g]);
  useEffect(() => () => clearTimeout(fanfare.current), []);
  // The podium told step by step: a cheer as each one rises, the fanfare with the winner.
  useEffect(() => {
    if (podium === null) return;
    clearTimeout(fanfare.current);
    if (podium === 1 || podium === 2) sfx.reveal();
    if (podium === 3) {
      sfx.fanfare();
      sfx.irrintzi();
    }
  }, [podium]);

  // The lunch game's recorded music and effects, when its pack has them.
  useEffect(() => {
    if (audible && samplesPin) void loadSamples(`${import.meta.env.BASE_URL}api/broadcast/${encodeURIComponent(samplesPin)}/`);
  }, [audible, samplesPin]);
  const samples = useSamples();
  const track = g && audible ? trackFor(g) : null;
  useEffect(() => {
    // Without its file: the lobby's synthesised tune, silence elsewhere.
    if (!setTrack(track) && track === 'sala') startMusic();
    else stopMusic();
  }, [track, samples]);
  useEffect(
    () => () => {
      setTrack(null);
      stopMusic();
    },
    [],
  );

  // No ticks when the countdown is hidden (they'd give the time away) or stopped (a Buzz in turn).
  const ticking = g?.phase === 'open' && !g.paused && g.question && !hidesClock(g.question.type) ? g.closesAt : null;
  useEffect(() => {
    if (!ticking) return;
    let last = Infinity;
    const h = setInterval(() => {
      const s = Math.ceil((ticking - serverNow()) / 1000);
      if (s !== last && s >= 1 && s <= 5) sfx.tick(s === 1);
      last = s;
    }, 100);
    return () => clearInterval(h);
  }, [ticking]);
}

/** The most the big screen's text grows (× its base size). */
const FIT_MAX = 2.4;

/**
 * Big-screen content as big as the screen allows (a TV on a wall, read from across the room):
 * `--fit` scales its text up from the base size (never down) while it still fits between the top
 * bar and the footer. Refitted when the window or the content (an image, the reveal) changes.
 */
function Fit({ className, min = 1, children }: { className: string; min?: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const stage = el?.parentElement;
    const page = stage?.parentElement;
    if (!el || !stage || !page) return;
    let busy = false;
    const fit = () => {
      if (busy) return;
      busy = true;
      const pad = parseFloat(getComputedStyle(page).paddingBottom) || 0;
      const gap = parseFloat(getComputedStyle(page).rowGap) || 0;
      // What's under the stage in the page's flow: the radio's window floats over it and takes no room.
      let below = stage.nextElementSibling;
      while (below && getComputedStyle(below).position === 'fixed') below = below.nextElementSibling;
      const foot = below?.getBoundingClientRect().height ?? 0;
      const room = window.innerHeight - stage.getBoundingClientRect().top - foot - gap - pad;
      const fits = (k: number) => {
        el.style.setProperty('--fit', String(k));
        // offsetHeight, not the box on screen: over the lava pit it's drawn shrunk, and would seem to have room to grow.
        // (the 3 %: the answers bounce in a little larger than they are, and measured right then nothing would fit)
        return el.offsetHeight <= room && el.scrollWidth <= el.clientWidth * 1.03;
      };
      let lo = min;
      let hi = FIT_MAX;
      if (fits(hi)) lo = hi;
      else for (let i = 0; i < 7; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) lo = mid;
        else hi = mid;
      }
      el.style.setProperty('--fit', lo.toFixed(3));
      busy = false;
    };
    fit();
    const ro = new ResizeObserver(() => requestAnimationFrame(fit));
    ro.observe(stage);
    for (const c of el.children) ro.observe(c);
    // An image arriving changes the height.
    el.addEventListener('load', fit, true);
    return () => {
      ro.disconnect();
      el.removeEventListener('load', fit, true);
    };
  });
  return (
    <div className={`fit ${className}`} ref={ref}>
      {children}
    </div>
  );
}
