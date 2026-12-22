import { createContext, useContext, useEffect, useRef } from 'react';
import { AVATARS_BASE, type Figure } from './useAvatars';

// The lunch game's drawn people around the big screen. Motion only where it means something
// (someone arrives, wins, gets an award); while a question is being read nothing moves.
// Nothing is drawn for someone without an avatar, or in a game without a pack.

/** True once the game's avatar pack is loaded (Present provides it from useAvatars). */
export const AvatarsReady = createContext(false);

export const hasAvatar = (ready: boolean, who: string | null | undefined): who is string => !!who && ready && !!window.DQAvatars?.has(who);

/**
 * One animated person, `who` = their guest-list name. `state` is one of the renderer's states
 * (llega, espera, primero, premio…); with `then` it settles into that one after a moment.
 */
export function AvatarFigure({ who, state, then, className }: { who: string | null | undefined; state: string; then?: string; className?: string }) {
  const ready = useContext(AvatarsReady);
  const host = useRef<HTMLDivElement>(null);
  const fig = useRef<Figure | null>(null);
  const shown = hasAvatar(ready, who);
  useEffect(() => {
    if (!shown || !host.current) return;
    fig.current = window.DQAvatars!.figura(host.current, { base: AVATARS_BASE, key: who });
    return () => {
      fig.current?.destroy();
      fig.current = null;
    };
  }, [shown, who]);
  useEffect(() => {
    fig.current?.set(state, then);
  }, [shown, who, state, then]);
  if (!shown) return null;
  return <div className={`avatar-fig ${className ?? ''}`} ref={host} />;
}

/** Their still round face, `px` wide (the leaderboard: recognised from across the room, no motion). */
export function AvatarFace({ who, px }: { who: string | null | undefined; px: number }) {
  const ready = useContext(AvatarsReady);
  const host = useRef<HTMLSpanElement>(null);
  const shown = hasAvatar(ready, who);
  useEffect(() => {
    if (shown && host.current) window.DQAvatars!.cara(host.current, { base: AVATARS_BASE, key: who, px });
  }, [shown, who, px]);
  if (!shown) return null;
  return <span className="avatar-face" ref={host} style={{ width: px, height: px }} />;
}
