// checkFormat: validates a D in a local directory against plans/data-format.md.
// Structural checks read D through the same data layer as queries do. The FTS
// integrity checks need a writable connection, so they run on an in-memory copy
// of the global database assembled from its chunks.
import fs from 'node:fs';
import path from 'node:path';
import type { Database } from '@sqlite.org/sqlite-wasm';
import { attachBytes, detach } from '../data/connection.ts';
import { dbSizeFromHeader } from '../data/chunks.ts';
import { openLocal } from '../data/node.ts';
import { nameId } from './ids.ts';
import { CHUNK_SIZE, FORMAT_VERSION, GLOBAL_DIR, chunkFileName, modulePath } from './layout.ts';
import { constIds, type RichText } from './richtext.ts';
import { loadSchemas } from './schema.ts';

const MAX_PROBLEMS = 200;

export async function checkFormat(dir: string): Promise<string[]> {
  const problems: string[] = [];
  const problem = (msg: string) => {
    if (problems.length < MAX_PROBLEMS) problems.push(msg);
  };

  const chunkBytes = checkChunks(dir, problem);
  if (!chunkBytes) return problems;

  const conn = await openLocal(dir);
  const { db, sqlite3 } = conn;
  const schemas = loadSchemas();
  const scalar = (sql: string, bind?: any[]) => db.selectValue(sql, bind) as number;
  const rows = (sql: string, bind?: any[]) => db.selectObjects(sql, bind) as Record<string, any>[];

  // Reference schemas, from the DDL.
  const reference = (ddl: string) => {
    const ref = new sqlite3.oo1.DB(':memory:');
    ref.exec(ddl);
    const out = schemaOf(ref, 'main');
    ref.close();
    return out;
  };
  const globalSchema = reference(schemas.global);
  const moduleSchema = reference(schemas.module);

  // Global database.
  if (scalar('PRAGMA global.user_version') !== FORMAT_VERSION) problem(`global: user_version is not ${FORMAT_VERSION}`);
  compareSchemas('global', schemaOf(db, 'global'), globalSchema, problem);
  if (scalar('SELECT count(*) FROM global.build') !== 1) problem('global: build must have exactly one row');

  for (const table of ['decl', 'module']) {
    for (const r of rows(`SELECT id, name FROM global.${table}`)) {
      if (r.id !== nameId(r.name)) problem(`global.${table}: id of ${r.name} is not the hash of its name`);
    }
  }
  const dangling: [string, string][] = [
    ['decl.module_id', 'SELECT count(*) FROM global.decl WHERE module_id NOT IN (SELECT id FROM global.module)'],
    ['dep.src_id', 'SELECT count(*) FROM global.dep WHERE src_id NOT IN (SELECT id FROM global.decl)'],
    ['dep.dst_id', 'SELECT count(*) FROM global.dep WHERE dst_id NOT IN (SELECT id FROM global.decl)'],
    ['dep.part', "SELECT count(*) FROM global.dep WHERE part NOT IN ('type', 'value')"],
    ['import.module_id', 'SELECT count(*) FROM global.import WHERE module_id NOT IN (SELECT id FROM global.module)'],
    ['import.imported_id', 'SELECT count(*) FROM global.import WHERE imported_id NOT IN (SELECT id FROM global.module)'],
    ['instance.class_id', 'SELECT count(*) FROM global.instance WHERE class_id NOT IN (SELECT id FROM global.decl)'],
    ['instance.instance_id', 'SELECT count(*) FROM global.instance WHERE instance_id NOT IN (SELECT id FROM global.decl)'],
    ['module_line.module_id', 'SELECT count(*) FROM global.module_line WHERE module_id NOT IN (SELECT id FROM global.module)'],
  ];
  for (const [what, sql] of dangling) {
    const n = scalar(sql);
    if (n) problem(`global.${what}: ${n} rows refer to nothing`);
  }
  if (scalar('SELECT count(*) FROM global.name_fts_docsize') !== scalar('SELECT count(*) FROM global.decl')) {
    problem('global.name_fts: row count differs from decl');
  }

  checkFts(sqlite3, chunkBytes, problem);

  // Module databases.
  for (const m of rows('SELECT id, name, path, n_lines, n_decls FROM global.module')) {
    const file = path.join(dir, modulePath(m.name));
    if (!fs.existsSync(file)) {
      problem(`module ${m.name}: missing ${modulePath(m.name)}`);
      continue;
    }
    attachBytes(conn, 'm', conn.readModule(m.name));
    try {
      checkModule(m, db, moduleSchema, problem);
    } finally {
      detach(conn, 'm');
    }
  }
  db.close();
  return problems;
}

function checkChunks(dir: string, problem: (m: string) => void): Uint8Array | null {
  const gdir = path.join(dir, GLOBAL_DIR);
  if (!fs.existsSync(gdir)) {
    problem(`missing ${GLOBAL_DIR}/`);
    return null;
  }
  const names = fs.readdirSync(gdir).sort();
  const parts: Uint8Array[] = [];
  names.forEach((name, i) => {
    if (name !== chunkFileName(i)) problem(`${GLOBAL_DIR}/${name}: expected ${chunkFileName(i)}`);
    const bytes = fs.readFileSync(path.join(gdir, name));
    if (i < names.length - 1 && bytes.length !== CHUNK_SIZE) problem(`${GLOBAL_DIR}/${name}: not ${CHUNK_SIZE} bytes`);
    parts.push(new Uint8Array(bytes));
  });
  if (parts.length === 0) {
    problem(`${GLOBAL_DIR}/ is empty`);
    return null;
  }
  const total = parts.reduce((s, p) => s + p.length, 0);
  const all = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    all.set(p, pos);
    pos += p.length;
  }
  const size = dbSizeFromHeader(all);
  if (size !== total) problem(`global: header gives ${size} bytes but chunks hold ${total}`);
  return all;
}

type SchemaRow = { type: string; name: string; sql: string };

function schemaOf(db: Database, schema: string): Map<string, SchemaRow> {
  const out = new Map<string, SchemaRow>();
  const rs = db.selectObjects(
    `SELECT type, name, sql FROM ${schema}.sqlite_schema WHERE name NOT LIKE 'sqlite_%'`,
  ) as SchemaRow[];
  for (const r of rs) out.set(r.name, { ...r, sql: (r.sql ?? '').replace(/\s+/g, ' ').trim() });
  return out;
}

function compareSchemas(label: string, got: Map<string, SchemaRow>, want: Map<string, SchemaRow>, problem: (m: string) => void) {
  for (const [name, w] of want) {
    const g = got.get(name);
    if (!g) problem(`${label}: missing ${w.type} ${name}`);
    else if (g.sql !== w.sql) problem(`${label}: ${w.type} ${name} differs from schema.sql`);
  }
  for (const [name, g] of got) if (!want.has(name)) problem(`${label}: unexpected ${g.type} ${name}`);
}

function checkFts(sqlite3: any, bytes: Uint8Array, problem: (m: string) => void) {
  const { capi, wasm } = sqlite3;
  const db = new sqlite3.oo1.DB(':memory:');
  try {
    const p = wasm.allocFromTypedArray(bytes);
    db.checkRc(capi.sqlite3_deserialize(db.pointer, 'main', p, bytes.length, bytes.length,
      capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE));
    const ic = db.selectValue('PRAGMA integrity_check');
    if (ic !== 'ok') problem(`global: integrity_check: ${ic}`);
    // rank 1 also compares an external-content index with its content table.
    for (const [t, rank] of [['name_fts', 0], ['doc_fts', 0], ['name_tri', 1], ['source_tri', 1]] as const) {
      try {
        db.exec(`INSERT INTO ${t}(${t}, rank) VALUES ('integrity-check', ${rank})`);
      } catch (e: any) {
        problem(`global.${t}: FTS integrity check failed: ${e.message}`);
      }
    }
  } finally {
    db.close();
  }
}

function checkModule(m: Record<string, any>, db: Database, moduleSchema: Map<string, SchemaRow>, problem: (msg: string) => void) {
  const label = `module ${m.name}`;
  const scalar = (sql: string, bind?: any[]) => db.selectValue(sql, bind) as number;
  const rows = (sql: string, bind?: any[]) => db.selectObjects(sql, bind) as Record<string, any>[];

  if (scalar('PRAGMA m.user_version') !== FORMAT_VERSION) problem(`${label}: user_version is not ${FORMAT_VERSION}`);
  compareSchemas(label, schemaOf(db, 'm'), moduleSchema, problem);

  const info = rows('SELECT name, path FROM m.module_info');
  if (info.length !== 1 || info[0].name !== m.name || info[0].path !== m.path) {
    problem(`${label}: module_info does not match global.module`);
  }
  if (scalar('SELECT count(*) FROM m.source_line') !== m.n_lines) problem(`${label}: n_lines differs from source_line`);
  if (scalar('SELECT count(*) FROM m.decl') !== m.n_decls) problem(`${label}: n_decls differs from decl`);

  const local = new Set<number>();
  for (const r of rows('SELECT id, name FROM m.decl')) {
    local.add(r.id);
    if (r.id !== nameId(r.name)) problem(`${label}: id of ${r.name} is not the hash of its name`);
  }
  const notGlobal = scalar(
    'SELECT count(*) FROM m.decl d LEFT JOIN global.decl g ON g.id = d.id WHERE g.id IS NULL OR g.module_id != ?', [m.id]);
  if (notGlobal) problem(`${label}: ${notGlobal} declarations missing from global.decl or assigned another module`);

  const known = new Set(local);
  for (const r of rows(
    'SELECT e.id, e.name, g.id AS gid, gm.name AS gmodule, e.module FROM m.extern_decl e ' +
    'LEFT JOIN global.decl g ON g.id = e.id LEFT JOIN global.module gm ON gm.id = g.module_id')) {
    known.add(r.id);
    if (r.id !== nameId(r.name)) problem(`${label}: extern_decl id of ${r.name} is not the hash of its name`);
    if (r.gid === null) problem(`${label}: extern_decl ${r.name} is not in global.decl`);
    else if (r.gmodule !== r.module) problem(`${label}: extern_decl ${r.name} has the wrong module`);
  }

  const refs: [string, number | null][] = [];
  for (const r of rows('SELECT decl_id AS id FROM m.source_ref')) refs.push(['source_ref', r.id]);
  for (const r of rows('SELECT projection_id AS id, type FROM m.field')) {
    refs.push(['field.projection_id', r.id]);
    for (const id of richTextIds(r.type, `${label}: field type`, problem)) refs.push(['field type', id]);
  }
  for (const r of rows('SELECT inductive_id, ctor_id FROM m.ctor')) {
    refs.push(['ctor.inductive_id', r.inductive_id], ['ctor.ctor_id', r.ctor_id]);
  }
  for (const r of rows('SELECT name, parent_id, signature FROM m.decl')) {
    if (r.parent_id !== null) refs.push(['decl.parent_id', r.parent_id]);
    for (const id of richTextIds(r.signature, `${label}: signature of ${r.name}`, problem)) refs.push(['signature', id]);
  }
  for (const r of rows('SELECT decl_id, target_id FROM m.doc_link')) {
    if (r.decl_id !== 0 && !local.has(r.decl_id)) problem(`${label}: doc_link.decl_id ${r.decl_id} is not a declaration here`);
    refs.push(['doc_link.target_id', r.target_id]);
  }
  const bad = new Map<string, number>();
  for (const [what, id] of refs) if (id === null || !known.has(id)) bad.set(what, (bad.get(what) ?? 0) + 1);
  for (const [what, n] of bad) problem(`${label}: ${n} ${what} references are neither local nor in extern_decl`);
}

function richTextIds(json: string, label: string, problem: (m: string) => void): number[] {
  let rt: RichText;
  try {
    rt = JSON.parse(json);
  } catch {
    problem(`${label}: not valid JSON`);
    return [];
  }
  if (typeof rt?.text !== 'string' || !Array.isArray(rt.spans)) {
    problem(`${label}: not rich text`);
    return [];
  }
  let prevStart = -1;
  for (const [s, e] of rt.spans) {
    if (!(s >= prevStart && s <= e && e <= rt.text.length)) {
      problem(`${label}: spans out of order or out of range`);
      break;
    }
    prevStart = s;
  }
  return constIds(rt);
}
