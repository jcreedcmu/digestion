// Stage 1: the VFS in Node, with the chunk backend reading local chunk files.
// Runs checks 1-5 from PLAN.md for each fixture, records backend reads and chunk fetches
// per query, and writes web/db/expected.json for the browser stages.
import fs from 'node:fs';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { installReadOnlyVfs } from './web/vfs.js';
import { ChunkedBackend, chunkFileName } from './web/chunked-backend.js';
import { querySet, probeQuery, runQuery } from './web/queries.js';

const DB_DIR = new URL('./web/db/', import.meta.url);
const BUILD = new URL('./build/', import.meta.url);
const params = JSON.parse(fs.readFileSync(new URL('params.json', DB_DIR)));
const queries = querySet(params);
const probe = probeQuery(params);
// Expected rows per fixture, from the in-memory open; stages 2 and 3 compare against these.
const expected = {};
const sqlite3 = await sqlite3InitModule();
const { capi, wasm, oo1 } = sqlite3;

// Chunk backend over local chunk files, with a fetch counter and a failure switch.
function localChunkedBackend(dir) {
  const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json', dir)));
  const counter = { fetches: 0, fail: false };
  const backend = new ChunkedBackend(manifest, (i) => {
    counter.fetches++;
    if (counter.fail) throw new Error('simulated backend failure');
    return new Uint8Array(fs.readFileSync(new URL(chunkFileName(i), dir)));
  });
  return { backend, counter };
}

function openMemory(bytes) {
  const db = new oo1.DB();
  const p = wasm.allocFromTypedArray(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length));
  const rc = capi.sqlite3_deserialize(db.pointer, 'main', p, bytes.length, bytes.length,
    capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_READONLY);
  db.checkRc(rc);
  return db;
}

const openVfs = (vfsName) => new oo1.DB({ filename: 'file:fixture.db?immutable=1', flags: 'r', vfs: vfsName });
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };

const fixtures = fs.readdirSync(DB_DIR).filter((f) => fs.existsSync(new URL(`${f}/manifest.json`, DB_DIR))).sort();
for (const file of fixtures) {
  console.log(`\n== ${file}`);
  const path = new URL(`${file}.db`, BUILD);
  const { backend, counter } = localChunkedBackend(new URL(`${file}/`, DB_DIR));
  const vfsName = `ro-${file}`;
  const stats = installReadOnlyVfs(sqlite3, vfsName, backend);

  // Check 1: registered and opens.
  let db;
  try {
    db = openVfs(vfsName);
    check('1 register + open', capi.sqlite3_js_vfs_list().includes(vfsName) && runQuery(db, queries[0])[0][0] > 0);
  } catch (e) { check('1 register + open', false, e.message); continue; }

  // Check 2: identical results to an in-memory standard open of the unchunked file.
  const mem = openMemory(fs.readFileSync(path));
  const mismatches = [];
  const exp = expected[file] = { probe: runQuery(mem, probe) };
  for (const q of queries) {
    const want = exp[`q${q.n}`] = runQuery(mem, q);
    if (JSON.stringify(runQuery(db, q)) !== JSON.stringify(want)) mismatches.push(q.n);
    console.log(`     q${q.n}: ${want.length} rows`);
  }
  mem.close();
  check('2 same results as in-memory', mismatches.length === 0, mismatches.length ? `mismatch in ${mismatches}` : '');

  // Check 3: integrity check.
  const ic = db.selectValues('PRAGMA integrity_check');
  check('3 integrity_check', ic.length === 1 && ic[0] === 'ok', ic.slice(0, 3).join('; '));

  // Check 4: writes refused with a read-only error.
  try { db.exec('CREATE TABLE z(x)'); check('4 write refused', false, 'CREATE TABLE succeeded'); }
  catch (e) { check('4 write refused', (e.resultCode & 0xff) === capi.SQLITE_READONLY, `${e.resultCode}: ${e.message}`); }

  // Check 5: backend failure surfaces as an I/O error; the connection recovers.
  // Use a fresh connection and an id far from anything read so far, so the pages are not cached.
  db.close();
  db = openVfs(vfsName);
  runQuery(db, queries[0]);
  counter.fail = true;
  let err;
  try { runQuery(db, probe); } catch (e) { err = e; }
  counter.fail = false;
  const recovered = JSON.stringify(runQuery(db, probe)) === JSON.stringify(exp.probe);
  check('5 backend failure -> IOERR, then recovers', err && (err.resultCode & 0xff) === capi.SQLITE_IOERR && recovered,
    err ? `${err.resultCode}: ${err.message}` : 'no error raised');
  db.close();

  // Recorded: backend reads and chunk fetches per query on a fresh connection
  // (includes open + schema load).
  const counts = {};
  for (const q of queries) {
    const c = openVfs(vfsName);
    backend.reads = 0;
    counter.fetches = 0;
    runQuery(c, q);
    counts[`q${q.n}`] = `${backend.reads} reads / ${counter.fetches} chunk fetches`;
    c.close();
  }
  console.log(`  chunk size ${backend.manifest.chunkSize}; per query on a fresh connection:`, counts);
  console.log('  refused opens:', stats.refusedOpens.length ? stats.refusedOpens : 'none');
}

fs.writeFileSync(new URL('expected.json', DB_DIR), JSON.stringify(expected) + '\n');
console.log(`\nwrote ${new URL('expected.json', DB_DIR).pathname}`);

const loc = fs.readFileSync(new URL('./web/vfs.js', import.meta.url), 'utf8').split('\n')
  .filter((l) => l.trim() && !l.trim().startsWith('//')).length;
console.log(`\nVFS lines of code (excluding comments and blanks): ${loc}`);
const allPass = results.every((r) => r.ok);
console.log(allPass ? 'ALL PASS' : 'SOME FAILED');
if (!allPass) process.exitCode = 1;
