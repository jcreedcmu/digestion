// Builds the synthetic databases with the stock SQLite WASM build and writes each one,
// for the browser, as web/db/<name>/manifest.json plus fixed-size chunk files. Also writes two
// small page-local databases, web/db/local-{1,2}.db, that the browser downloads whole.
// The example queries in web/index.html use values that exist in this data
// (N = 150000 rows in a, fixed seed).
import fs from 'node:fs';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { chunkFileName } from './web/chunks.js';

const N = 150000;
const PAGE_SIZES = [4096, 65536];
const SEED = 0x5eed1234;
// Size of each chunk file served to the browser. This is the only place it is set.
const CHUNK_SIZE = 64 * 1024;
const OUT = new URL('./web/db/', import.meta.url);

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generate(rand) {
  const syll = ['ka', 'lo', 'mi', 'ne', 'ru', 'sa', 'ti', 'vo', 'ze', 'qu', 'ba', 'do', 'fi', 'gu', 'he', 'jo'];
  const vocab = new Set();
  while (vocab.size < 4000) {
    let w = '';
    const k = 2 + Math.floor(rand() * 3);
    for (let i = 0; i < k; i++) w += syll[Math.floor(rand() * syll.length)];
    vocab.add(w);
  }
  const words = [...vocab];
  // Skewed choice: low indices are common, high indices rare.
  const word = () => words[Math.floor(words.length * rand() ** 3)];
  const a = [], b = [];
  for (let id = 1; id <= N; id++) {
    const name = `${word()} ${word()}`;
    const score = Math.round(rand() * 1e6) / 100;
    const len = 15 + Math.floor(rand() * 30);
    const body = Array.from({ length: len }, word).join(' ');
    a.push([id, name, score, body]);
    const nb = 1 + Math.floor(rand() * 5);
    for (let seq = 1; seq <= nb; seq++) b.push([id, seq, Math.floor(rand() * 1000), word()]);
  }
  return { words, a, b };
}

const sqlite3 = await sqlite3InitModule();
const data = generate(mulberry32(SEED));

for (const pageSize of PAGE_SIZES) {
  const db = new sqlite3.oo1.DB(':memory:');
  db.exec(`
    PRAGMA page_size = ${pageSize};
    CREATE TABLE a (id INTEGER PRIMARY KEY, name TEXT NOT NULL, score REAL NOT NULL, body TEXT NOT NULL);
    CREATE INDEX a_name ON a(name);
    CREATE TABLE b (a_id INTEGER NOT NULL REFERENCES a(id), seq INTEGER NOT NULL, qty INTEGER NOT NULL, note TEXT NOT NULL,
                    PRIMARY KEY (a_id, seq));
    CREATE VIRTUAL TABLE a_fts USING fts5(body, content='a', content_rowid='id');
    CREATE VIRTUAL TABLE a_tri USING fts5(body, content='a', content_rowid='id', tokenize='trigram');
  `);
  db.transaction(() => {
    const sa = db.prepare('INSERT INTO a VALUES (?, ?, ?, ?)');
    for (const r of data.a) sa.bind(r).stepReset();
    sa.finalize();
    const sb = db.prepare('INSERT INTO b VALUES (?, ?, ?, ?)');
    for (const r of data.b) sb.bind(r).stepReset();
    sb.finalize();
    for (const t of ['a_fts', 'a_tri']) db.exec(`INSERT INTO ${t}(${t}) VALUES ('rebuild'); INSERT INTO ${t}(${t}) VALUES ('optimize');`);
  });
  db.exec('ANALYZE; VACUUM');
  const bytes = sqlite3.capi.sqlite3_js_db_export(db.pointer);
  db.close();

  const dir = new URL(`fixture-${pageSize / 1024}k/`, OUT);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const chunkCount = Math.ceil(bytes.length / CHUNK_SIZE);
  for (let i = 0; i < chunkCount; i++) {
    fs.writeFileSync(new URL(chunkFileName(i), dir), bytes.subarray(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE));
  }
  fs.writeFileSync(new URL('manifest.json', dir), JSON.stringify({ size: bytes.length, chunkSize: CHUNK_SIZE, pageSize }) + '\n');
  console.log(`${dir.pathname}: ${bytes.length} bytes, page size ${pageSize}, ${chunkCount} chunks of ${CHUNK_SIZE} bytes`);
}

// Small databases standing in for the data that ships with one page of an app. The browser
// downloads each one whole and attaches it in memory. c.a_id refers to rows of a in the
// chunked databases above.
const LOCAL_TAGS = ['amber', 'birch', 'cedar', 'dune', 'ember', 'fern', 'grove', 'heath'];
for (const [n, seed] of [[1, 0x10ca1001], [2, 0x10ca1002]]) {
  const rand = mulberry32(seed);
  const ids = new Set();
  while (ids.size < 200) ids.add(1 + Math.floor(rand() * N));
  const db = new sqlite3.oo1.DB(':memory:');
  db.exec('CREATE TABLE c (a_id INTEGER PRIMARY KEY, tag TEXT NOT NULL); CREATE INDEX c_tag ON c(tag);');
  db.transaction(() => {
    const s = db.prepare('INSERT INTO c VALUES (?, ?)');
    for (const id of ids) s.bind([id, LOCAL_TAGS[Math.floor(rand() * LOCAL_TAGS.length)]]).stepReset();
    s.finalize();
  });
  db.exec('ANALYZE; VACUUM');
  const bytes = sqlite3.capi.sqlite3_js_db_export(db.pointer);
  db.close();
  const file = new URL(`local-${n}.db`, OUT);
  fs.writeFileSync(file, bytes);
  console.log(`${file.pathname}: ${bytes.length} bytes`);
}
