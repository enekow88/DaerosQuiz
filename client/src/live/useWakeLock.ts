import { useEffect } from 'react';

type WakeLockSentinel = { release(): Promise<void> };

/**
 * A phone that will lock itself during the game: browsers only let a page keep
 * the screen on over https (and on iPhones, only from iOS 16.4). Which kind of phone,
 * to say where its setting is; null when the page can do it alone.
 */
export function sleepyPhone(): 'iphone' | 'android' | null {
  const { userAgent, wakeLock } = navigator as { userAgent: string; wakeLock?: unknown };
  if (wakeLock) return null;
  return /iPhone|iPad|iPod/.test(userAgent) ? 'iphone' : /Android/.test(userAgent) ? 'android' : null;
}

/** Keep the screen awake while this page is open (where supported). */
export function useWakeLock(): void {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    const request = () => {
      const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<WakeLockSentinel> } }).wakeLock;
      wl?.request('screen').then((l) => (lock = l)).catch(() => {});
    };
    request();
    const onVisible = () => document.visibilityState === 'visible' && request();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => {});
    };
  }, []);
}
