// The data layer: one connection (connection.ts) with the global database attached as
// `global`, and module databases attached on demand, keeping the most recently used.

import sqlite3InitModule, { type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { FORMAT_VERSION, modulePath } from '../format/layout.ts';
import { attachBytes, detach, openConnection, type Connection } from './connection.ts';
import type { Storage } from './storage.ts';

export type Bind = readonly (string | number | null)[];

export interface BuildInfo {
  buildId: string;
  projectName: string;
  projectRev: string;
  toolchain: string;
  sourceUrlTemplate: string | null;
}

/** D is not in a format this code can read. */
export class FormatError extends Error {}

/** A module name that is not in the global database's `module` table. */
export class UnknownModuleError extends Error {}

// SQLite's stock build allows 10 attached databases; one is the global database.
const DEFAULT_MAX_MODULES = 8;

let sqlite3Promise: Promise<Sqlite3Static> | undefined;
let connections = 0;

export class Data {
  readonly build: BuildInfo;
  private readonly conn: Connection;
  private readonly storage: Storage;
  private readonly maxModules: number;
  /** Attached module databases, by module name, least recently used first. */
  private readonly attached = new Map<string, string>();
  private lock: Promise<unknown> = Promise.resolve();

  private constructor(conn: Connection, storage: Storage, maxModules: number) {
    this.conn = conn;
    this.storage = storage;
    this.maxModules = maxModules;
    // The version is in the database header, so this check reads only chunk 0.
    const version = this.userVersion('global');
    if (version !== FORMAT_VERSION) {
      throw new FormatError(`The global database has format version ${version}; this frontend reads version ${FORMAT_VERSION}.`);
    }
    this.exec('PRAGMA global.cache_size = -65536');
    const build = this.get<BuildInfo>(`SELECT build_id AS buildId, project_name AS projectName,
      project_rev AS projectRev, toolchain, source_url_template AS sourceUrlTemplate FROM global.build`);
    if (!build) throw new FormatError('The global database has no build row.');
    this.build = build;
  }

  /** Opens D from `storage`. */
  static async open(storage: Storage, opts: { maxModules?: number } = {}): Promise<Data> {
    const sqlite3 = await (sqlite3Promise ??= sqlite3InitModule());
    const conn = openConnection(sqlite3, (i) => storage.readChunk(i), `digestion-global-${connections++}`);
    return new Data(conn, storage, opts.maxModules ?? DEFAULT_MAX_MODULES);
  }

  close(): void {
    this.conn.db.close();
  }

  /** Global database page reads so far. */
  globalReads(): number {
    return this.conn.globalReads();
  }

  exec(sql: string, bind: Bind = []): void {
    this.conn.db.exec({ sql, bind: bind as (string | number | null)[] });
  }

  /** Rows of a query, as objects keyed by column name. */
  all<T>(sql: string, bind: Bind = []): T[] {
    return this.conn.db.selectObjects(sql, bind as (string | number | null)[]) as T[];
  }

  get<T>(sql: string, bind: Bind = []): T | undefined {
    return this.all<T>(sql, bind)[0];
  }

  /** Names of the attached module databases, least recently used first. */
  attachedModules(): string[] {
    return [...this.attached.keys()];
  }

  /**
   * Attaches the databases of `modules` if they are not attached already, then calls `fn`
   * with their schema names, in order. Calls are serialized, so a module stays attached
   * while `fn` runs; `fn` must be synchronous. Throws UnknownModuleError for a module
   * that is not in D.
   */
  withModules<T>(modules: readonly string[], fn: (schemas: string[]) => T): Promise<T> {
    if (modules.length > this.maxModules) throw new Error(`at most ${this.maxModules} modules at once`);
    const run = async () => {
      const schemas = [];
      for (const m of modules) schemas.push(await this.attach(m, modules));
      return fn(schemas);
    };
    const result = this.lock.then(run);
    this.lock = result.catch(() => {});
    return result;
  }

  private userVersion(schema: string): number {
    return this.get<{ user_version: number }>(`PRAGMA ${schema}.user_version`)!.user_version;
  }

  private async attach(module: string, keep: readonly string[]): Promise<string> {
    const existing = this.attached.get(module);
    if (existing) {
      this.attached.delete(module);
      this.attached.set(module, existing);
      return existing;
    }
    const row = this.get<{ id: number }>('SELECT id FROM global.module WHERE name = ?', [module]);
    if (!row) throw new UnknownModuleError(`No module named ${module}`);
    const schema = `m_${row.id}`;
    const bytes = await this.storage.readFile(modulePath(module));
    while (this.attached.size >= this.maxModules) {
      const victim = [...this.attached.keys()].find((m) => !keep.includes(m))!;
      detach(this.conn, this.attached.get(victim)!);
      this.attached.delete(victim);
    }
    attachBytes(this.conn, schema, bytes);
    const version = this.userVersion(schema);
    if (version !== FORMAT_VERSION) {
      detach(this.conn, schema);
      throw new FormatError(`Module ${module} has format version ${version}; this frontend reads version ${FORMAT_VERSION}.`);
    }
    this.attached.set(module, schema);
    return schema;
  }
}
