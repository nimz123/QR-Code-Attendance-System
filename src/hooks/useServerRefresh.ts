import { useEffect, useRef } from 'react';

const REFRESH_MS = 30000;

// Loads once when the screen opens, then again every 30 seconds while the tab is visible.
// `load` may change on every render without causing extra requests.
export function useServerRefresh(load: () => unknown, enabled = true) {
  const latest = useRef(load);
  latest.current = load;

  useEffect(() => {
    if (!enabled) return;
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') latest.current();
    };
    latest.current();
    const timer = window.setInterval(refreshIfVisible, REFRESH_MS);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [enabled]);
}
