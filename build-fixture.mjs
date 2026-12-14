// Builds the synthetic fixture databases with the stock SQLite WASM build.
// Usage: node build-fixture.mjs [rowsInA]
// Writes the whole databases to build/fixture-<pagesize>.db, and for the browser
// web/db/fixture-<pagesize>/ (manifest.json plus chunk files) and web/db/params.json.
import fs from 'node:fs';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { chunkFileName } from './web/chunked-backend.js';

const N = Number(process.argv[2] ?? 150000);
const PAGE_SIZES = [4096, 65536];
const SEED = 0x5eed1234;
// Size of each chunk file served to the browser. This is the only place it is set.
const CHUNK_SIZE = 64 * 1024;
const OUT = new URL('./web/db/', import.meta.url);
const BUILD = new URL('./build/', import.meta.url);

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
const { capi } = sqlite3;
const data = generate(mulberry32(SEED));
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(BUILD, { recursive: true });

for (const pageSize of PAGE_SIZES) {
  const db = new sqlite3.oo1.DB(':memory:');
  db.exec(`
    PRAGMA page_size = ${pageSize};
    CREATE TABLE a (id INTEGER PRIMARY KEY, name TEXT NOT NULL, score REAL NOT NULL, body TEXT NOT NULL);
    CREATE INDEX a_name ON a(name);
    CREATE TABLE b (a_id INTEGER NOT NULL REFERENCES a(id), seq INTEGER NOT NULL, qty INTEGER NOT NULL, note TEXT NOT NULL,
                    PRIMARY KEY (a_id, seq));
    CREATE VIRTUAL TABLE a_fts USING fts5(body, content='a', content_rowid='id');
  `);
  db.transaction(() => {
    const sa = db.prepare('INSERT INTO a VALUES (?, ?, ?, ?)');
    for (const r of data.a) sa.bind(r).stepReset();
    sa.finalize();
    const sb = db.prepare('INSERT INTO b VALUES (?, ?, ?, ?)');
    for (const r of data.b) sb.bind(r).stepReset();
    sb.finalize();
    db.exec("INSERT INTO a_fts(a_fts) VALUES ('rebuild'); INSERT INTO a_fts(a_fts) VALUES ('optimize');");
  });
  db.exec('VACUUM');
  const bytes = capi.sqlite3_js_db_export(db.pointer);
  const name = `fixture-${pageSize / 1024}k`;
  const file = new URL(`${name}.db`, BUILD);
  fs.writeFileSync(file, bytes);

  const dir = new URL(`${name}/`, OUT);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir);
  const chunkCount = Math.ceil(bytes.length / CHUNK_SIZE);
  for (let i = 0; i < chunkCount; i++) {
    fs.writeFileSync(new URL(chunkFileName(i), dir), bytes.subarray(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE));
  }
  fs.writeFileSync(new URL('manifest.json', dir),
    JSON.stringify({ size: bytes.length, chunkSize: CHUNK_SIZE, chunkCount, pageSize }, null, 2) + '\n');

  const depth = db.selectArrays(`
    SELECT name, max(length(path) - length(replace(path, '/', ''))) AS levels
    FROM dbstat WHERE name IN ('a', 'a_name', 'b', 'sqlite_autoindex_b_1', 'a_fts_data')
    GROUP BY name ORDER BY name`);
  console.log(`${file.pathname}: ${bytes.length} bytes, page_size ${db.selectValue('PRAGMA page_size')},`,
    `header bytes 18/19 = ${bytes[18]}/${bytes[19]}, ${chunkCount} chunks of ${CHUNK_SIZE} bytes`);
  console.log('  B-tree levels:', Object.fromEntries(depth));
  db.close();
}

// Query parameters chosen so that each query has rows to return.
const ftsTerm = data.words[400];
const params = {
  rows: N, seed: SEED,
  pointId: Math.floor(N * 0.37), rangeLo: Math.floor(N * 0.5), name: data.a[776][1],
  joinId: Math.floor(N * 0.81), aggLo: Math.floor(N * 0.1), ftsTerm, sortLo: Math.floor(N * 0.6),
};
fs.writeFileSync(new URL('params.json', OUT), JSON.stringify(params, null, 2) + '\n');
console.log('params', params);
