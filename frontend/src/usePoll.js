import { useEffect, useRef } from 'react';

// Runs load() now and then every `ms`, but only while the tab is visible and never while the last run is still going.
export function usePoll(load, ms, deps = []) {
  const busy = useRef(false);
  useEffect(() => {
    const run = async () => {
      if (busy.current || document.hidden) return;
      busy.current = true;
      try { await load(); } finally { busy.current = false; }
    };
    run();
    const t = setInterval(run, ms);
    const onVisible = () => { if (!document.hidden) run(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVisible); };
    // eslint-disable-next-line
  }, deps);
}
