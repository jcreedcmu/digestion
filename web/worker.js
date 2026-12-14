// Runs one test at a time on request from the page.
// Request:  {id, action, file?, n?}
// Reply:    {id, ok, detail, ...fetch stats}   (plus {type:'busy', on} during 'block')
// Every database read fetches only the chunk files it covers; nothing downloads a database in full.
import sqlite3InitModule from './sqlite-wasm/index.mjs';
import { installReadOnlyVfs } from './vfs.js';
import { ChunkedBackend } from './chunked-backend.js';
import { httpChunkFetcher } from './http-chunks.js';
import { querySet, probeQuery, runQuery } from './queries.js';

const FILES = ['fixture-4k', 'fixture-64k'];
const same = (rows, want) => JSON.stringify(rows) === JSON.stringify(want);
let S;

async function init() {
  const sqlite3 = await sqlite3InitModule({ print: () => {}, printErr: () => {} });
  const engineReadyMs = Math.round(performance.now());
  const wasm = performance.getEntriesByType('resource').find((e) => e.name.endsWith('sqlite3.wasm'));
  const params = await (await fetch('db/params.json')).json();
  const expected = await (await fetch('db/expected.json')).json();
  const logs = {}, backends = {}, failSwitch = {};
  for (const file of FILES) {
    const manifest = await (await fetch(`db/${file}/manifest.json`)).json();
    const log = logs[file] = [];
    const backend = backends[file] = new ChunkedBackend(manifest, httpChunkFetcher(`db/${file}`, log));
    const sw = failSwitch[file] = { fail: false };
    installReadOnlyVfs(sqlite3, `http-${file}`, {
      size: () => backend.size(),
      read: (o, n) => { if (sw.fail) throw new Error('simulated backend failure'); return backend.read(o, n); },
    });
  }
  return {
    sqlite3, params, expected, logs, backends, failSwitch,
    queries: querySet(params), probe: probeQuery(params),
    info: {
      sqliteVersion: sqlite3.version.libVersion, engineReadyMs,
      wasmTransferBytes: wasm?.transferSize, wasmDecodedBytes: wasm?.decodedBodySize,
      chunkSize: backends[FILES[0]].manifest.chunkSize,
    },
  };
}

const openVfs = (vfs) => new S.sqlite3.oo1.DB({ filename: 'file:fixture.db?immutable=1', flags: 'r', vfs });

// Classifies chunk fetches: served by the browser's HTTP cache, or from the network
// (split by the CDN's X-Cache header when present).
function fetchStats(entries) {
  const net = entries.filter((e) => e.browserCache !== true);
  const xc = (v) => net.filter((e) => (e.xCache ?? '').toUpperCase().includes(v)).length;
  return {
    fetches: entries.length,
    browserCache: entries.filter((e) => e.browserCache === true).length,
    unknownCache: entries.filter((e) => e.browserCache === null).length,
    network: net.length,
    networkBytes: net.reduce((s, e) => s + e.length, 0),
    cdnHit: xc('HIT'), cdnMiss: xc('MISS'),
  };
}

// Runs fn and reports the chunk fetches it made for one fixture.
function measure(file, fn) {
  const log = S.logs[file], start = log.length, t0 = performance.now();
  const out = fn();
  return { ...out, ...fetchStats(log.slice(start)), ms: Math.round(performance.now() - t0) };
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
      const reads0 = S.backends[file].reads;
      const rows = runQuery(db, S.queries.find((q) => q.n === n));
      const ok = same(rows, S.expected[file][`q${n}`]);
      return { ok, detail: `${rows.length} rows, ${S.backends[file].reads - reads0} page reads${ok ? '' : ', differs from expected'}` };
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

  chunks: () => {
    const entries = FILES.flatMap((f) => S.logs[f]);
    const bad = entries.filter((e) => e.status !== 200);
    const st = fetchStats(entries);
    const netTimes = entries.filter((e) => e.browserCache !== true).map((e) => e.ms).sort((a, b) => a - b);
    const first = entries[0] ?? {};
    const httpVersion = performance.getEntriesByType('resource').find((e) => e.name.includes('/db/fixture'))?.nextHopProtocol;
    const encodings = [...new Set(entries.map((e) => e.contentEncoding ?? 'none'))].join(', ');
    const fetched = FILES.map((f) => {
      const m = S.backends[f].manifest, distinct = new Set(S.logs[f].map((e) => e.chunk)).size;
      return `${f}: ${distinct} distinct chunks of ${m.chunkCount} (${(100 * distinct / m.chunkCount).toFixed(2)}%)`;
    });
    return {
      ok: entries.length > 0 && bad.length === 0,
      detail: [
        `${entries.length} chunk fetches so far, ${bad.length} not 200` + (bad.length ? `: ${JSON.stringify(bad[0])}` : ''),
        `browser cache ${st.browserCache}, network ${st.network} (CDN hit ${st.cdnHit}, CDN miss ${st.cdnMiss})` +
          (st.unknownCache ? `, ${st.unknownCache} with no timing entry` : ''),
        netTimes.length ? `per network fetch: median ${netTimes[netTimes.length >> 1].toFixed(1)} ms, max ${netTimes.at(-1).toFixed(1)} ms` : '',
        `HTTP version ${httpVersion ?? 'unknown'}; Cache-Control ${first.cacheControl}; ETag ${first.etag}; Last-Modified ${first.lastModified}; Content-Encoding ${encodings}`,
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
