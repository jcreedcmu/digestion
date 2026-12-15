// One SQLite connection whose main database is empty and in memory. The page attaches the
// real databases itself:
//   remote:  ATTACH 'file:remote?vfs=fixture-64k&immutable=1' AS remote   (ordinary SQL)
//   local:   .deserialize <schema> <url>   (downloads the file whole, attaches it read-only in memory)
// Request: {sql}. Reply: {columns, rows, rowCount} or {error}, plus fetch statistics.
import sqlite3InitModule from './sqlite-wasm/index.mjs';
import { installReadOnlyVfs } from './vfs.js';
import { chunkedBackend } from './chunks.js';

// Each chunked database gets a VFS of the same name.
const REMOTE = ['fixture-4k', 'fixture-64k'];
const MAX_ROWS = 500;

// The default limit is 250 entries; chunks.js needs one per fetch to spot cache hits.
performance.setResourceTimingBufferSize(1_000_000);

const ready = (async () => {
  const t0 = performance.now();
  const sqlite3 = await sqlite3InitModule({ print: () => {}, printErr: () => {} });
  const remotes = [];
  for (const name of REMOTE) {
    const manifest = await (await fetch(`db/${name}/manifest.json`)).json();
    const log = [];
    const backend = chunkedBackend(`db/${name}`, manifest, log);
    installReadOnlyVfs(sqlite3, name, backend);
    remotes.push({ backend, log });
  }
  const db = new sqlite3.oo1.DB(':memory:');
  self.postMessage({ ready: `SQLite ${sqlite3.version.libVersion} ready in ${Math.round(performance.now() - t0)} ms; nothing attached yet` });
  return { sqlite3, db, remotes };
})();
ready.catch((e) => self.postMessage({ failed: `Engine failed to start: ${e.message}` }));

// Downloads the database file at `url` and attaches it as `schema`, in memory and read-only.
async function deserialize({ sqlite3: { capi, wasm }, db }, schema, url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  db.exec({ sql: "ATTACH ':memory:' AS ?", bind: [schema] });
  // The buffer comes from sqlite3_malloc; SQLite frees it on DETACH, or at once if this fails.
  const p = wasm.allocFromTypedArray(bytes);
  const rc = capi.sqlite3_deserialize(db.pointer, schema, p, bytes.length, bytes.length,
    capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_READONLY);
  if (rc) {
    db.exec({ sql: 'DETACH ?', bind: [schema] });
    db.checkRc(rc);
  }
  return bytes.length;
}

async function run(ctx, sql) {
  const text = sql.trim();
  if (text.startsWith('.')) {
    const m = text.match(/^\.deserialize\s+(\S+)\s+(\S+)$/);
    if (!m) throw new Error('The only dot-command is .deserialize <schema> <url>');
    const bytes = await deserialize(ctx, m[1], m[2]);
    return { columns: ['schema', 'url', 'bytes'], rows: [[m[1], m[2], bytes]], rowCount: 1 };
  }
  const columns = [];
  const rows = ctx.db.exec({ sql, rowMode: 'array', returnValue: 'resultRows', columnNames: columns });
  return { columns, rows: rows.slice(0, MAX_ROWS), rowCount: rows.length };
}

self.onmessage = async ({ data: { sql } }) => {
  const ctx = await ready;
  const start = ctx.remotes.map((r) => ({ fetches: r.log.length, reads: r.backend.reads }));
  const t0 = performance.now();
  let result;
  try {
    result = await run(ctx, sql);
  } catch (e) {
    result = { error: e.message };
  }
  const fetches = ctx.remotes.flatMap((r, i) => r.log.slice(start[i].fetches));
  const network = fetches.filter((f) => !f.browserCache);
  const xCache = (v) => network.filter((f) => f.xCache?.includes(v)).length;
  self.postMessage({
    ...result,
    ms: Math.round(performance.now() - t0),
    pageReads: ctx.remotes.reduce((s, r, i) => s + r.backend.reads - start[i].reads, 0),
    fetches: fetches.length,
    browserCache: fetches.length - network.length,
    networkBytes: network.reduce((s, f) => s + f.length, 0),
    cdnHit: xCache('HIT'),
    cdnMiss: xCache('MISS'),
  });
};
