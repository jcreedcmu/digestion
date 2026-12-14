// Opens each database once through our VFS and runs the SQL the page sends.
// Request: {db, sql}. Reply: {columns, rows, rowCount} or {error}, plus fetch statistics.
import sqlite3InitModule from './sqlite-wasm/index.mjs';
import { installReadOnlyVfs } from './vfs.js';
import { chunkedBackend } from './chunks.js';

const DATABASES = ['fixture-4k', 'fixture-64k'];
const MAX_ROWS = 500;

// The default limit is 250 entries; chunks.js needs one per fetch to spot cache hits.
performance.setResourceTimingBufferSize(1_000_000);

const ready = (async () => {
  const t0 = performance.now();
  const sqlite3 = await sqlite3InitModule({ print: () => {}, printErr: () => {} });
  const dbs = {};
  for (const name of DATABASES) {
    const manifest = await (await fetch(`db/${name}/manifest.json`)).json();
    const log = [];
    const backend = chunkedBackend(`db/${name}`, manifest, log);
    installReadOnlyVfs(sqlite3, name, backend);
    const db = new sqlite3.oo1.DB({ filename: 'file:db?immutable=1', flags: 'r', vfs: name });
    dbs[name] = { db, backend, log };
  }
  self.postMessage({ ready: `SQLite ${sqlite3.version.libVersion} ready in ${Math.round(performance.now() - t0)} ms` });
  return dbs;
})();
ready.catch((e) => self.postMessage({ failed: `Engine failed to start: ${e.message}` }));

self.onmessage = async ({ data: { db: name, sql } }) => {
  const { db, backend, log } = (await ready)[name];
  const start = log.length, reads = backend.reads, t0 = performance.now();
  let result;
  try {
    const columns = [];
    const rows = db.exec({ sql, rowMode: 'array', returnValue: 'resultRows', columnNames: columns });
    result = { columns, rows: rows.slice(0, MAX_ROWS), rowCount: rows.length };
  } catch (e) {
    result = { error: e.message };
  }
  const fetches = log.slice(start), network = fetches.filter((f) => !f.browserCache);
  const xCache = (v) => network.filter((f) => f.xCache?.includes(v)).length;
  self.postMessage({
    ...result,
    ms: Math.round(performance.now() - t0),
    pageReads: backend.reads - reads,
    fetches: fetches.length,
    browserCache: fetches.length - network.length,
    networkBytes: network.reduce((s, f) => s + f.length, 0),
    cdnHit: xCache('HIT'),
    cdnMiss: xCache('MISS'),
  });
};
