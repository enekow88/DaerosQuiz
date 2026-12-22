import { useEffect, useState } from 'react';
import { SILENCE_MS, type HostGameState, type LiveErrorCode } from '../../../shared/protocol';
import { ACK_TIMEOUT_MS, reconnectSocket, socket, syncClock } from '../socket';

/**
 * Attach this (logged-in host) socket to a live game and follow its state.
 * Used by both the control screen and the presenter view; any number of host
 * screens can be attached at once, and each re-attaches after a reconnect.
 */
export function useHostGame(pin: string): { g: HostGameState | null; error: LiveErrorCode | null } {
  const [g, setG] = useState<HostGameState | null>(null);
  const [error, setError] = useState<LiveErrorCode | null>(null);

  useEffect(() => {
    // The server repeats itself every few seconds: silence means the line is dead, however it looks.
    let quiet = 0;
    const listen = () => {
      clearTimeout(quiet);
      quiet = window.setTimeout(() => {
        attach();
        listen();
      }, SILENCE_MS);
    };
    const onState = (s: HostGameState) => {
      listen();
      syncClock(s.serverNow);
      setG(s);
    };
    const attach = () => {
      if (!socket.connected) return; // on its way: it attaches when it connects
      socket.timeout(ACK_TIMEOUT_MS).emit('host:attach', { pin }, (err, r) => {
        if (err) return reconnectSocket();
        setError(r.ok ? null : r.error);
      });
    };
    socket.on('host:state', onState);
    socket.on('connect', attach);
    attach();
    listen();
    return () => {
      clearTimeout(quiet);
      socket.off('host:state', onState);
      socket.off('connect', attach);
    };
  }, [pin]);

  return { g, error };
}

/**
 * Where the phones go. The big screen's own address, unless it was opened with `?join=https://…` (the TV on the
 * computer that runs the server, the phones from outside): kept in this browser (main.tsx); `?join=` empty forgets it.
 */
function joinBase(): string {
  const own = `${location.origin}${import.meta.env.BASE_URL}`;
  try {
    const url = localStorage.getItem('daerosquiz.join');
    if (url && /^https?:\/\/[^\s?#]+$/.test(url)) return url.endsWith('/') ? url : `${url}/`;
  } catch {
    /* its own */
  }
  return own;
}
/** Join link players can open directly (the landing page reads ?pin=). */
export const joinUrl = (pin: string) => `${joinBase()}?pin=${pin}`;
/** The join address without scheme or PIN, for reading off a screen. */
export const joinHost = () => joinBase().replace(/^https?:\/\//, '').replace(/\/$/, '');
export const spacedPin = (pin: string) => `${pin.slice(0, 3)} ${pin.slice(3)}`;
