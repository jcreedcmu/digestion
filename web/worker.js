// Runs one test at a time on request from the page.
// Request:  {id, action, file?}
// Reply:    {id, ok, detail, requests, bytes, ms}   (plus {type:'busy', on} during 'block')
// Every database read is a targeted range request; nothing downloads a database in full.
import sqlite3InitModule from './sqlite-wasm/index.mjs';
import { installReadOnlyVfs } from './vfs.js';
import { HttpBackend } from './http-backend.js';
import { querySet, probeQuery, runQuery } from './queries.js';

const FILES = ['fixture-4k.db', 'fixture-64k.db'];
const same = (rows, want) => JSON.stringify(rows) === JSON.stringify(want);
let S;

async function init() {
  const sqlite3 = await sqlite3InitModule({ print: () => {}, printErr: () => {} });
  const engineReadyMs = Math.round(performance.now());
  const wasm = performance.getEntriesByType('resource').find((e) => e.name.endsWith('sqlite3.wasm'));
  const params = await (await fetch('db/params.json')).json();
  const expected = await (await fetch('db/expected.json')).json();
  const backends = {}, failSwitch = {};
  for (const file of FILES) {
    const http = backends[file] = new HttpBackend(`db/${file}`);
    const sw = failSwitch[file] = { fail: false };
    installReadOnlyVfs(sqlite3, `http-${file}`, {
      size: () => http.size(),
      read: (o, n) => { if (sw.fail) throw new Error('simulated backend failure'); return http.read(o, n); },
    });
  }
  backends.norange = new HttpBackend('/norange/db/tiny.db');
  installReadOnlyVfs(sqlite3, 'http-norange', backends.norange);
  return {
    sqlite3, params, expected, backends, failSwitch,
    queries: querySet(params), probe: probeQuery(params),
    info: {
      sqliteVersion: sqlite3.version.libVersion, engineReadyMs,
      wasmTransferBytes: wasm?.transferSize, wasmDecodedBytes: wasm?.decodedBodySize,
    },
  };
}

const openVfs = (vfs) => new S.sqlite3.oo1.DB({ filename: 'file:fixture.db?immutable=1', flags: 'r', vfs });

// Runs fn and reports the range requests it made against one backend.
function measure(backendKey, fn) {
  const log = S.backends[backendKey].log, start = log.length, t0 = performance.now();
  const out = fn();
  const entries = log.slice(start);
  return { ...out, requests: entries.length, bytes: entries.reduce((s, e) => s + e.length, 0), ms: Math.round(performance.now() - t0) };
}

const ACTIONS = {
  init: () => ({ ok: true, detail: '', info: S.info }),

  open: (file) => measure(file, () => {
    const db = openVfs(`http-${file}`);
    try {
      const listed = S.sqlite3.capi.sqlite3_js_vfs_list().includes(`http-${file}`);
      const ps = db.selectValue('PRAGMA page_size');
      return { ok: listed && ps > 0, detail: `listed=${listed}, page_size ${ps}` };
    } finally { db.close(); }
  }),

  query: (file, n) => measure(file, () => {
    const db = openVfs(`http-${file}`);
    try {
      const rows = runQuery(db, S.queries.find((q) => q.n === n));
      const ok = same(rows, S.expected[file][`q${n}`]);
      return { ok, detail: `${rows.length} rows${ok ? '' : ', differs from expected'}` };
    } finally { db.close(); }
  }),

  readonly: (file) => measure(file, () => {
    const db = openVfs(`http-${file}`);
    try { db.exec('CREATE TABLE z(x)'); return { ok: false, detail: 'CREATE TABLE succeeded' }; }
    catch (e) { return { ok: (e.resultCode & 0xff) === S.sqlite3.capi.SQLITE_READONLY, detail: e.message.replace(/^.*: /, '') }; }
    finally { db.close(); }
  }),

  failure: (file) => measure(file, () => {
    const db = openVfs(`http-${file}`);
    try {
      runQuery(db, S.queries[0]);
      S.failSwitch[file].fail = true;
      let err;
      try { runQuery(db, S.probe); } catch (e) { err = e; } finally { S.failSwitch[file].fail = false; }
      const recovered = same(runQuery(db, S.probe), S.expected[file].probe);
      const ioerr = err && (err.resultCode & 0xff) === S.sqlite3.capi.SQLITE_IOERR;
      return { ok: ioerr && recovered, detail: `${err ? err.message.replace(/^.*: /, '') : 'no error'}; ${recovered ? 'recovered' : 'did not recover'}` };
    } finally { db.close(); }
  }),

  norange: () => measure('norange', () => {
    let err;
    try { const d = openVfs('http-norange'); try { runQuery(d, { sql: 'SELECT * FROM a' }); } finally { d.close(); } } catch (e) { err = e; }
    const statuses = [...new Set(S.backends.norange.log.map((e) => e.status))];
    const ok = err && (err.resultCode & 0xff) === S.sqlite3.capi.SQLITE_IOERR && statuses.includes(200) && !statuses.includes(206);
    return { ok, detail: `${err ? err.message.replace(/^.*: /, '') : 'no error'}; HTTP statuses seen: ${statuses}` };
  }),

  block: (file) => measure(file, () => {
    const db = openVfs(`http-${file}`);
    self.postMessage({ type: 'busy', on: true });
    const t0 = performance.now();
    let lookups = 0;
    while (performance.now() - t0 < 500 && lookups < S.params.rows / 997) {
      runQuery(db, { sql: 'SELECT * FROM a WHERE id = ?', bind: [1 + ((lookups * 7919) % S.params.rows)] });
      lookups++;
    }
    const busyMs = Math.round(performance.now() - t0);
    self.postMessage({ type: 'busy', on: false });
    db.close();
    return { ok: true, detail: `${lookups} point lookups`, busyMs };
  }),

  ranges: () => {
    const entries = FILES.flatMap((f) => S.backends[f].log);
    const bad = entries.filter((e) => e.status !== 206 || e.length !== e.last - e.first + 1 ||
      e.contentRange !== `bytes ${e.first}-${e.last}/${e.contentRange?.split('/')[1]}` || e.contentEncoding);
    const times = entries.map((e) => e.ms).sort((a, b) => a - b);
    const first = entries[0] ?? {};
    const httpVersion = performance.getEntriesByType('resource').find((e) => e.name.includes('/db/fixture'))?.nextHopProtocol;
    const fetched = FILES.map((f) => {
      const b = S.backends[f], bytes = b.log.reduce((s, e) => s + e.length, 0);
      return `${f}: ${(bytes / 1024).toFixed(0)} KiB of ${(b.size() / 1048576).toFixed(1)} MiB (${(100 * bytes / b.size()).toFixed(3)}%)`;
    });
    return {
      ok: entries.length > 0 && bad.length === 0,
      detail: [
        `${entries.length} range requests so far, ${bad.length} bad` + (bad.length ? `: ${JSON.stringify(bad[0])}` : ''),
        entries.length ? `per request: median ${times[times.length >> 1].toFixed(1)} ms, max ${times.at(-1).toFixed(1)} ms` : '',
        `HTTP version ${httpVersion ?? 'unknown'}; Cache-Control ${first.cacheControl}; ETag ${first.etag}; Last-Modified ${first.lastModified}`,
        ...fetched,
      ].filter(Boolean).join('\n'),
    };
  },
};

self.onmessage = async ({ data: { id, action, file, n } }) => {
  try {
    S ??= await init();
    self.postMessage({ id, ...ACTIONS[action](file, n) });
  } catch (e) {
    self.postMessage({ id, ok: false, detail: `error: ${e.message ?? e}` });
  }
};
