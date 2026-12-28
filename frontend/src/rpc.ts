// The typed message channel between the UI and the query module in the worker.

import type { BuildInfo } from './data/data.ts';
import type { Queries } from './query/queries.ts';

type Methods = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [K in keyof Queries as Queries[K] extends (...args: any[]) => unknown ? K : never]: Queries[K];
};

/** The query module as seen from the main thread: every query, returning a promise. */
export type Api = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [K in keyof Methods]: Methods[K] extends (...args: infer A) => infer R ? (...args: A) => Promise<Awaited<R>> : never;
};

export type ToWorker =
  | { init: { root: string } }
  | { id: number; method: string; args: unknown[] };

export type FromWorker =
  | { ready: BuildInfo }
  | { failed: string }
  | { id: number; result: unknown }
  | { id: number; error: string };

/** Starts the query module in `worker` on D at `root` (an absolute URL ending in '/'). */
export function connect(worker: Worker, root: string): { api: Api; ready: Promise<BuildInfo> } {
  let nextId = 0;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let ready!: { resolve: (b: BuildInfo) => void; reject: (e: Error) => void };
  const readyPromise = new Promise<BuildInfo>((resolve, reject) => { ready = { resolve, reject }; });

  worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
    if ('ready' in data) return ready.resolve(data.ready);
    if ('failed' in data) return ready.reject(new Error(data.failed));
    const p = pending.get(data.id);
    if (!p) return;
    pending.delete(data.id);
    if ('error' in data) p.reject(new Error(data.error));
    else p.resolve(data.result);
  };
  worker.onerror = (e) => ready.reject(new Error(`Worker error: ${e.message}`));
  worker.postMessage({ init: { root } } satisfies ToWorker);

  const api = new Proxy({} as Api, {
    get: (_target, method: string) => (...args: unknown[]) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        worker.postMessage({ id, method, args } satisfies ToWorker);
      }),
  });
  return { api, ready: readyPromise };
}
