import { useEffect, useState } from 'react';

const NOTICE_MS = 3500;

/** Something under the finger that scrolls or drags by itself, and isn't at its top. */
function movesItself(el: EventTarget | null): boolean {
  for (let n = el instanceof Element ? el : null; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
    if (n.matches('input, textarea, canvas') || n.scrollTop > 0) return true;
  }
  return false;
}

/**
 * While a game is on, a phone's gestures don't take its player out of it:
 * - pulling down doesn't reload the page (Android and iPhone);
 * - "back" (Android's button or gesture, the iPhone's swipe from the edge) stays
 *   in the game. True for a few seconds afterwards, to say how to leave for real.
 * Zooming and selecting text are switched off in the styles (html.in-game).
 */
export function useStayPut(active: boolean): boolean {
  const [notice, setNotice] = useState(false);
  useEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    root.classList.add('in-game');
    const here = location.pathname;

    // A spare copy of this page in the history: "back" uses it up and changes nothing.
    // Chrome only honours one added after a tap, so each first tap after a "back" adds it.
    let spare = false;
    let h = 0;
    const add = () => {
      if (spare) return;
      spare = true;
      history.pushState(history.state, '', location.href);
    };
    const onBack = () => {
      // Reloaded and not tapped since: there was no spare, and this is the page before. Come back.
      if (location.pathname !== here) return history.forward();
      history.pushState(history.state, '', location.href);
      spare = false;
      setNotice(true);
      clearTimeout(h);
      h = window.setTimeout(() => setNotice(false), NOTICE_MS);
    };
    // (Arriving here was a tap already, unless the page was reloaded.)
    if ((navigator as { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive !== false) add();
    window.addEventListener('popstate', onBack);
    window.addEventListener('click', add);

    let x = 0;
    let y = 0;
    const onStart = (e: TouchEvent) => {
      x = e.touches[0].clientX;
      y = e.touches[0].clientY;
    };
    const onMove = (e: TouchEvent) => {
      const down = e.touches[0].clientY - y;
      if (e.touches.length === 1 && e.cancelable && down > 0 && down > Math.abs(e.touches[0].clientX - x) && window.scrollY <= 0 && !movesItself(e.target)) e.preventDefault();
    };
    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchmove', onMove, { passive: false });
    return () => {
      root.classList.remove('in-game');
      clearTimeout(h);
      setNotice(false);
      window.removeEventListener('popstate', onBack);
      window.removeEventListener('click', add);
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchmove', onMove);
    };
  }, [active]);
  return notice;
}
