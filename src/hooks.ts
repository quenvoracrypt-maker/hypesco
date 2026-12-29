import { useEffect, useRef, useState } from 'react';
import { safeJsonParse } from './securityGuard';

export function usePoll<T>(fn: () => Promise<T>, ms: number, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setLoading(true);

    const run = () =>
      fn()
        .then(d => {
          if (live) {
            setData(d);
            setError('');
            setLoading(false);
          }
        })
        .catch(e => {
          if (live) {
            setError(e instanceof Error ? e.message : String(e));
            setLoading(false);
          }
        });

    run();
    const id = ms > 0 ? window.setInterval(run, ms) : undefined;
    return () => {
      live = false;
      if (id) clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, loading, error };
}

export function useLocal<T>(key: string, init: T) {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? safeJsonParse<T>(raw, init) : init;
    } catch {
      return init;
    }
  });

  const keyRef = useRef(key);
  useEffect(() => {
    try {
      localStorage.setItem(keyRef.current, JSON.stringify(v));
    } catch {
      // ignore storage quota errors
    }
  }, [v]);

  return [v, setV] as const;
}
