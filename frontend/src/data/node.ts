// Reading D from a local directory under Node.
import fs from 'node:fs';
import path from 'node:path';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { chunkPath, modulePath } from '../format/layout.ts';
import { openConnection, type Connection } from './connection.ts';

export async function initSqlite() {
  return sqlite3InitModule();
}

export async function openLocal(dir: string): Promise<Connection & { readModule(name: string): Uint8Array }> {
  const sqlite3 = await initSqlite();
  const conn = openConnection(sqlite3, (i) => new Uint8Array(fs.readFileSync(path.join(dir, chunkPath(i)))));
  return {
    ...conn,
    readModule: (name) => new Uint8Array(fs.readFileSync(path.join(dir, modulePath(name)))),
  };
}
