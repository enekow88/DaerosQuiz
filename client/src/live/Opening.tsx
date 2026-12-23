import { useEffect, useRef, useState } from 'react';
import type { HostGameState } from '../../../shared/protocol';

/**
 * The lunch game's opening film (`intro.mp4` beside the broadcast's takes: it shows the guests, so it lives in the
 * server's data folder like them). It plays full screen on the big screen once everyone on the guest list is in
 * (or when the host presses I), before the booth's first word; the commentators greet them when it ends.
 * Shown once per game on this screen (a reload doesn't show it again).
 */
export type OpeningState = 'none' | 'ready' | 'playing' | 'done';

const FILE = 'intro.mp4';
const KEY = (pin: string) => `daerosquiz.opening.${pin}`;
/** All in: the film starts after a breath. */
const SETTLE_MS = 2500;
const url = (pin: string, file = FILE) => `${import.meta.env.BASE_URL}api/broadcast/${encodeURIComponent(pin)}/${file}`;

export function useOpening(pin: string, g: HostGameState | null, enabled: boolean) {
  const [state, setState] = useState<OpeningState>(() => {
    try {
      return localStorage.getItem(KEY(pin)) === 'done' ? 'done' : 'none';
    } catch {
      return 'none';
    }
  });
  const [src, setSrc] = useState<string | null>(null);
  const checked = useRef(false);

  // Is there one? Then it's fetched whole beforehand: it must not stall on the big screen.
  useEffect(() => {
    if (!enabled || checked.current || state === 'done') return;
    checked.current = true;
    let live = true;
    // Asked first (quick), so the booth holds its greeting from the start; then the film itself.
    fetch(url(pin), { method: 'HEAD', credentials: 'same-origin' })
      .then((r) => {
        if (!live || !r.ok) return null;
        setState((s) => (s === 'none' ? 'ready' : s));
        return fetch(url(pin), { credentials: 'same-origin' }).then((f) => (f.ok ? f.blob() : null));
      })
      .then((b) => {
        if (!live || !b) return;
        setSrc(URL.createObjectURL(b));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, pin]);

  const finish = () => {
    setState('done');
    try {
      localStorage.setItem(KEY(pin), 'done');
    } catch {
      /* not kept */
    }
  };

  // The game started without it (or during it, from another host screen): it's gone.
  useEffect(() => {
    if (!g || g.phase === 'lobby') return;
    if (state === 'playing') finish();
    else if (state === 'ready' || state === 'none') setState('done');
  }, [g?.phase, state]); // eslint-disable-line react-hooks/exhaustive-deps

  // Everyone on the list is in: it starts.
  const allIn = !!g && g.phase === 'lobby' && !!g.roster?.length && g.roster.every((n) => g.players.some((p) => p.name === n && p.connected));
  useEffect(() => {
    if (state !== 'ready' || !allIn) return;
    const id = window.setTimeout(() => setState('playing'), SETTLE_MS);
    return () => clearTimeout(id);
  }, [state, allIn]);

  return {
    state,
    src,
    /** I: start it now (whoever is missing), or cut it short. */
    toggle: () => {
      if (state === 'ready') setState('playing');
      else if (state === 'playing') finish();
    },
    finish,
  };
}

export function OpeningFilm({ src, onEnd }: { src: string; onEnd: () => void }) {
  const v = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = v.current;
    if (!el) return;
    // A screen that hasn't had a click yet may refuse sound: then it plays silent rather than not at all.
    el.play().catch(() => {
      el.muted = true;
      el.play().catch(onEnd);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="opening-film">
      <video ref={v} src={src} playsInline onEnded={onEnd} onError={onEnd} />
    </div>
  );
}

/**
 * The closing credits (`creditos.mp4`, beside the opening film): once the game has ended (after the goodbye), full
 * screen, once per game on this screen; C plays them again, or cuts them short. Fetched whole well before the end.
 */
const CREDITS = 'creditos.mp4';
const CREDITS_KEY = (pin: string) => `daerosquiz.credits.${pin}`;
/** The game is over: the credits roll after a breath. */
const CREDITS_SETTLE_MS = 2000;

export function useCredits(pin: string, g: HostGameState | null, enabled: boolean) {
  const [src, setSrc] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const seen = () => {
    try {
      return localStorage.getItem(CREDITS_KEY(pin)) === 'done';
    } catch {
      return false;
    }
  };
  const checked = useRef(false);
  // Fetched once the game is under way (not in the lobby, where the opening film is being fetched).
  const started = !!g && g.phase !== 'lobby';
  useEffect(() => {
    if (!enabled || !started || checked.current) return;
    checked.current = true;
    let live = true;
    fetch(url(pin, CREDITS), { credentials: 'same-origin' })
      .then((f) => (f.ok ? f.blob() : null))
      .then((b) => live && b && setSrc(URL.createObjectURL(b)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [enabled, started, pin]);

  const ended = g?.phase === 'ended';
  useEffect(() => {
    if (!ended || !src || seen()) return;
    const id = window.setTimeout(() => setPlaying(true), CREDITS_SETTLE_MS);
    return () => clearTimeout(id);
  }, [ended, src]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = () => {
    setPlaying(false);
    try {
      localStorage.setItem(CREDITS_KEY(pin), 'done');
    } catch {
      /* not kept */
    }
  };
  return {
    src,
    playing: playing && !!src,
    /** C: again (once the game is over), or cut short. */
    toggle: () => {
      if (playing) finish();
      else if (ended && src) setPlaying(true);
    },
    finish,
  };
}
