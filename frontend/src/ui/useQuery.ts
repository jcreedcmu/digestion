// A hook for calling the query module from components. Results are cached by key, so
// revisiting a view shows its data at once.

import { useEffect, useState } from 'react';

type Entry = { promise: Promise<unknown>; value?: unknown; error?: Error; done: boolean };
const cache = new Map<string, Entry>();
const MAX_ENTRIES = 300;

function entry(key: string, fn: () => Promise<unknown>): Entry {
  let e = cache.get(key);
  if (e) {
    cache.delete(key);
  } else {
    const fresh: Entry = { promise: fn(), done: false };
    fresh.promise.then((v) => { fresh.value = v; fresh.done = true; },
      (err) => { fresh.error = err instanceof Error ? err : new Error(String(err)); fresh.done = true; });
    e = fresh;
    if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  }
  cache.set(key, e);
  return e;
}

export interface QueryState<T> {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
}

/** Runs `fn` for `key` (skipped when key is null) and re-renders when it settles. */
export function useQuery<T>(key: string | null, fn: () => Promise<T>): QueryState<T> {
  const [, rerender] = useState(0);
  const e = key === null ? undefined : entry(key, fn);
  useEffect(() => {
    if (!e || e.done) return;
    let live = true;
    e.promise.finally(() => { if (live) rerender((n) => n + 1); }).catch(() => {});
    return () => { live = false; };
  }, [e]);
  if (!e) return { data: undefined, error: undefined, loading: false };
  return { data: e.value as T | undefined, error: e.error, loading: !e.done };
}
