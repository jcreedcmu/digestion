// One SQLite connection with the global database attached through the chunk
// VFS, and module databases attached from their bytes. Independent of where the
// bytes come from; see node.ts for reading D from a local directory.
import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { chunkedBackend } from './chunks.ts';
import { installReadOnlyVfs } from './vfs.ts';

export const GLOBAL_VFS = 'digestion-global';

export type Connection = {
  sqlite3: Sqlite3Static;
  db: Database;
  // Global database page reads so far.
  globalReads(): number;
};

// Each connection in one process needs its own `vfsName`.
export function openConnection(sqlite3: Sqlite3Static, fetchChunk: (i: number) => Uint8Array,
  vfsName: string = GLOBAL_VFS): Connection {
  const backend = chunkedBackend(fetchChunk);
  installReadOnlyVfs(sqlite3, vfsName, backend);
  const db = new sqlite3.oo1.DB(':memory:');
  db.exec(`ATTACH 'file:global?vfs=${vfsName}&immutable=1' AS global`);
  return { sqlite3, db, globalReads: () => backend.reads };
}

// Attaches the database in `bytes` as `schema`, read-only and in memory.
export function attachBytes(conn: Connection, schema: string, bytes: Uint8Array): void {
  const { capi, wasm } = conn.sqlite3;
  conn.db.exec({ sql: "ATTACH ':memory:' AS ?", bind: [schema] });
  // The buffer comes from sqlite3_malloc; SQLite frees it on DETACH, or at once if this fails.
  const p = wasm.allocFromTypedArray(new Uint8Array(bytes));
  const rc = capi.sqlite3_deserialize(conn.db.pointer!, schema, p, bytes.length, bytes.length,
    capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_READONLY);
  if (rc) {
    conn.db.exec({ sql: 'DETACH ?', bind: [schema] });
    conn.db.checkRc(rc);
  }
}

export function detach(conn: Connection, schema: string): void {
  conn.db.exec({ sql: 'DETACH ?', bind: [schema] });
}
