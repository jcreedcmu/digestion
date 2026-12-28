// Worker entry point: opens D over HTTP and answers query requests from the UI.

import { Data } from './data/data.ts';
import { httpStorage } from './data/storage.ts';
import { Queries } from './query/queries.ts';
import type { FromWorker, ToWorker } from './rpc.ts';

const post = (m: FromWorker) => self.postMessage(m);
let queries: Promise<Queries> | undefined;

self.onmessage = async ({ data }: MessageEvent<ToWorker>) => {
  if ('init' in data) {
    queries = Data.open(httpStorage(data.init.root)).then((d) => new Queries(d));
    queries.then((q) => post({ ready: q.build() }), (e) => post({ failed: e instanceof Error ? e.message : String(e) }));
    return;
  }
  try {
    const q = (await queries!) as unknown as Record<string, (...args: unknown[]) => unknown>;
    if (typeof q[data.method] !== 'function' || data.method === 'constructor') throw new Error(`no query ${data.method}`);
    post({ id: data.id, result: await q[data.method](...data.args) });
  } catch (e) {
    post({ id: data.id, error: e instanceof Error ? e.message : String(e) });
  }
};
