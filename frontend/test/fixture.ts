// A small hand-written D with two modules, for the query module tests and for trying the
// UI before a larger fake D is available. Every value the tests check is written out here.
//
//   node test/fixture.ts <out-dir>     writes the fixture to <out-dir>

import fs from 'node:fs';
import path from 'node:path';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { splitIntoChunks } from '../src/data/chunks.ts';
import { nameId } from '../src/format/ids.ts';
import { chunkPath, FORMAT_VERSION, GLOBAL_DIR, modulePath } from '../src/format/layout.ts';
import { nameTokens } from '../src/format/names.ts';
import type { RichText } from '../src/format/richtext.ts';
import { loadSchemas } from '../src/format/schema.ts';

interface DeclSpec {
  name: string;
  kind: string;
  /** Range of the command: [startLine, startCol, endLine, endCol]. */
  range: [number, number, number, number];
  /** Defining occurrence: line, and the token as written there. */
  nameAt?: [number, string];
  signature: RichText;
  docstring?: string;
  attributes?: string[];
  parent?: string;
  generated?: boolean;
  visibility?: string;
  noncomputable?: boolean;
}

interface ModuleSpec {
  name: string;
  path: string;
  doc: string | null;
  imports: string[];
  source: string[];
  decls: DeclSpec[];
  fields?: { structure: string; name: string; projection: string; type: RichText }[];
  ctors?: { inductive: string; ctor: string }[];
  /** Identifier occurrences: line, token as written, nth occurrence on the line, target. */
  refs: [number, string, number, string][];
  /** Docstring code spans that name a declaration: decl, token inside backticks, target. */
  docLinks?: [string, string, string][];
}

export interface Dep {
  src: string;
  dst: string;
  part: 'type' | 'value';
}

/**
 * Rich text for `text`: every identifier that is a key of `consts` becomes a const span of
 * that declaration, every identifier in `bvars` a bvar span numbered by its position there,
 * and each `terms` entry [substring, hover] a term span with that hover.
 */
async function rich(text: string, consts: Record<string, string>, bvars: string[] = [],
  terms: [string, RichText][] = []): Promise<RichText> {
  const spans: RichText['spans'] = [];
  const hovers: RichText[] = [];
  for (const [sub, hover] of terms) {
    const start = text.indexOf(sub);
    spans.push([start, start + sub.length, 'term', hovers.length]);
    hovers.push(hover);
  }
  for (const m of text.matchAll(/[A-Za-z_][A-Za-z0-9_.']*/g)) {
    const [start, end] = [m.index, m.index + m[0].length];
    if (m[0] in consts) spans.push([start, end, 'const', nameId(consts[m[0]])]);
    else if (bvars.includes(m[0])) spans.push([start, end, 'bvar', bvars.indexOf(m[0])]);
  }
  // Sorted by start; an enclosing term span comes before the spans inside it.
  spans.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  return hovers.length ? { text, spans, hovers } : { text, spans };
}

const plain = (text: string): RichText => ({ text, spans: [] });

async function spec(): Promise<{ modules: ModuleSpec[]; deps: Dep[] }> {
  const basicConsts = { Point: 'Demo.Point', 'Point.add': 'Demo.Point.add', Color: 'Demo.Color' };
  const basic: ModuleSpec = {
    name: 'Demo.Basic',
    path: 'Demo/Basic.lean',
    doc: '# Basic definitions\n\nPoints in the plane and colours.',
    imports: [],
    source: [
      '/-! # Basic definitions',
      '',
      'Points in the plane and colours. -/',
      '',
      'namespace Demo',
      '',
      '/-- A point in the plane, with integer coordinates. -/',
      'structure Point where',
      '  x : Int',
      '  y : Int',
      '',
      '/-- Adds two points coordinatewise. -/',
      'def Point.add (p q : Point) : Point :=',
      '  ⟨p.x + q.x, p.y + q.y⟩',
      '',
      '/-- Addition of points is commutative: $p + q = q + p$. See `Point.add`. -/',
      '@[simp]',
      'theorem Point.add_comm (p q : Point) : Point.add p q = Point.add q p := by',
      '  simp [Point.add, Int.add_comm]',
      '',
      '/-- The three primary colours. -/',
      'inductive Color where',
      '  | red',
      '  | green',
      '  | blue',
      '',
      'end Demo',
    ],
    decls: [
      { name: 'Demo.Point', kind: 'structure', range: [7, 0, 10, 9], nameAt: [8, 'Point'],
        signature: await rich('structure Demo.Point : Type', {}),
        docstring: 'A point in the plane, with integer coordinates.' },
      { name: 'Demo.Point.x', kind: 'def', range: [9, 2, 9, 9], nameAt: [9, 'x'], parent: 'Demo.Point', generated: true,
        signature: await rich('def Demo.Point.x (self : Point) : Int', basicConsts, ['self']) },
      { name: 'Demo.Point.y', kind: 'def', range: [10, 2, 10, 9], nameAt: [10, 'y'], parent: 'Demo.Point', generated: true,
        signature: await rich('def Demo.Point.y (self : Point) : Int', basicConsts, ['self']) },
      { name: 'Demo.Point.mk', kind: 'ctor', range: [8, 0, 10, 9], parent: 'Demo.Point', generated: true,
        signature: await rich('Demo.Point.mk (x y : Int) : Point', basicConsts, ['x', 'y']) },
      { name: 'Demo.Point.add', kind: 'def', range: [12, 0, 14, 24], nameAt: [13, 'Point.add'],
        signature: await rich('def Demo.Point.add (p q : Point) : Point', basicConsts, ['p', 'q']),
        docstring: 'Adds two points coordinatewise.' },
      { name: 'Demo.Point.add_comm', kind: 'theorem', range: [16, 0, 19, 32], nameAt: [18, 'Point.add_comm'],
        signature: await rich('theorem Demo.Point.add_comm (p q : Point) : Point.add p q = Point.add q p', basicConsts,
          ['p', 'q'], [['Point.add p q', plain('Point')]]),
        docstring: 'Addition of points is commutative: $p + q = q + p$. See `Point.add`.', attributes: ['simp'] },
      { name: 'Demo.Color', kind: 'inductive', range: [21, 0, 25, 8], nameAt: [22, 'Color'],
        signature: await rich('inductive Demo.Color : Type', {}), docstring: 'The three primary colours.' },
      ...(['red', 'green', 'blue'] as const).map((c, i) => ({
        name: `Demo.Color.${c}`, kind: 'ctor', range: [23 + i, 2, 23 + i, 4 + c.length] as [number, number, number, number],
        nameAt: [23 + i, c] as [number, string], parent: 'Demo.Color', signature: plain(`Demo.Color.${c} : Color`),
      })),
    ],
    fields: [
      { structure: 'Demo.Point', name: 'x', projection: 'Demo.Point.x', type: plain('Int') },
      { structure: 'Demo.Point', name: 'y', projection: 'Demo.Point.y', type: plain('Int') },
    ],
    ctors: [
      { inductive: 'Demo.Point', ctor: 'Demo.Point.mk' },
      { inductive: 'Demo.Color', ctor: 'Demo.Color.red' },
      { inductive: 'Demo.Color', ctor: 'Demo.Color.green' },
      { inductive: 'Demo.Color', ctor: 'Demo.Color.blue' },
    ],
    refs: [
      [8, 'Point', 0, 'Demo.Point'],
      [9, 'x', 0, 'Demo.Point.x'],
      [10, 'y', 0, 'Demo.Point.y'],
      [13, 'Point.add', 0, 'Demo.Point.add'],
      [13, 'Point', 1, 'Demo.Point'],
      [13, 'Point', 2, 'Demo.Point'],
      [18, 'Point.add_comm', 0, 'Demo.Point.add_comm'],
      [18, 'Point', 1, 'Demo.Point'],
      [18, 'Point.add', 1, 'Demo.Point.add'],
      [18, 'Point.add', 2, 'Demo.Point.add'],
      [19, 'Point.add', 0, 'Demo.Point.add'],
      [22, 'Color', 0, 'Demo.Color'],
      [23, 'red', 0, 'Demo.Color.red'],
      [24, 'green', 0, 'Demo.Color.green'],
      [25, 'blue', 0, 'Demo.Color.blue'],
    ],
    docLinks: [['Demo.Point.add_comm', 'Point.add', 'Demo.Point.add']],
  };

  const orderConsts = { Point: 'Demo.Point', norm: 'Demo.Point.norm', 'Point.add': 'Demo.Point.add' };
  const order: ModuleSpec = {
    name: 'Demo.Order',
    path: 'Demo/Order.lean',
    doc: 'Norms of points.',
    imports: ['Demo.Basic'],
    source: [
      'import Demo.Basic',
      '',
      '/-! Norms of points. -/',
      '',
      'namespace Demo.Point',
      '',
      '/-- The squared norm $x^2 + y^2$ of a `Demo.Point`. -/',
      'def norm (p : Point) : Int :=',
      '  p.x * p.x + p.y * p.y',
      '',
      'theorem norm_add_comm (p q : Point) : norm (Point.add p q) = norm (Point.add q p) := by',
      '  rw [Point.add_comm]',
      '',
      'end Demo.Point',
    ],
    decls: [
      { name: 'Demo.Point.norm', kind: 'def', range: [7, 0, 9, 23], nameAt: [8, 'norm'],
        signature: await rich('def Demo.Point.norm (p : Point) : Int', orderConsts, ['p']),
        docstring: 'The squared norm $x^2 + y^2$ of a `Demo.Point`.' },
      { name: 'Demo.Point.norm_add_comm', kind: 'theorem', range: [11, 0, 12, 20], nameAt: [11, 'norm_add_comm'],
        signature: await rich('theorem Demo.Point.norm_add_comm (p q : Point) : norm (Point.add p q) = norm (Point.add q p)',
          orderConsts, ['p', 'q']) },
    ],
    refs: [
      [8, 'norm', 0, 'Demo.Point.norm'],
      [8, 'Point', 0, 'Demo.Point'],
      [11, 'norm_add_comm', 0, 'Demo.Point.norm_add_comm'],
      [11, 'Point', 0, 'Demo.Point'],
      [11, 'norm', 1, 'Demo.Point.norm'],
      [11, 'Point.add', 0, 'Demo.Point.add'],
      [11, 'norm', 2, 'Demo.Point.norm'],
      [11, 'Point.add', 1, 'Demo.Point.add'],
      [12, 'Point.add_comm', 0, 'Demo.Point.add_comm'],
    ],
    docLinks: [['Demo.Point.norm', 'Demo.Point', 'Demo.Point']],
  };

  const deps: Dep[] = [
    { src: 'Demo.Point.x', dst: 'Demo.Point', part: 'type' },
    { src: 'Demo.Point.y', dst: 'Demo.Point', part: 'type' },
    { src: 'Demo.Point.mk', dst: 'Demo.Point', part: 'type' },
    { src: 'Demo.Point.add', dst: 'Demo.Point', part: 'type' },
    { src: 'Demo.Point.add', dst: 'Demo.Point.mk', part: 'value' },
    { src: 'Demo.Point.add', dst: 'Demo.Point.x', part: 'value' },
    { src: 'Demo.Point.add', dst: 'Demo.Point.y', part: 'value' },
    { src: 'Demo.Point.add_comm', dst: 'Demo.Point', part: 'type' },
    { src: 'Demo.Point.add_comm', dst: 'Demo.Point.add', part: 'type' },
    { src: 'Demo.Point.norm', dst: 'Demo.Point', part: 'type' },
    { src: 'Demo.Point.norm', dst: 'Demo.Point.x', part: 'value' },
    { src: 'Demo.Point.norm', dst: 'Demo.Point.y', part: 'value' },
    { src: 'Demo.Point.norm_add_comm', dst: 'Demo.Point', part: 'type' },
    { src: 'Demo.Point.norm_add_comm', dst: 'Demo.Point.add', part: 'type' },
    { src: 'Demo.Point.norm_add_comm', dst: 'Demo.Point.norm', part: 'type' },
    { src: 'Demo.Point.norm_add_comm', dst: 'Demo.Point.add_comm', part: 'value' },
  ];
  return { modules: [basic, order], deps };
}

/** Column of the nth occurrence of `token` in `line`. */
function columnOf(line: string, token: string, nth: number): number {
  let col = -1;
  for (let i = 0; i <= nth; i++) {
    col = line.indexOf(token, col + 1);
    if (col < 0) throw new Error(`no occurrence ${nth} of ${token} in ${JSON.stringify(line)}`);
  }
  return col;
}

const firstParagraph = (doc: string | undefined) => doc?.split(/\n\s*\n/)[0] ?? null;

/** Writes the fixture to `dir`, replacing anything there. */
export async function writeFixture(dir: string): Promise<void> {
  const sqlite3 = await sqlite3InitModule();
  const { modules, deps } = await spec();
  const declModule = new Map<string, ModuleSpec>();
  for (const m of modules) for (const d of m.decls) declModule.set(d.name, m);
  const id = (name: string) => nameId(name);

  fs.rmSync(dir, { recursive: true, force: true });

  const schemas = loadSchemas();
  const newDb = (kind: 'module' | 'global') => {
    const db = new sqlite3.oo1.DB(':memory:');
    db.exec(schemas[kind]);
    db.exec(`PRAGMA user_version = ${FORMAT_VERSION}`);
    return db;
  };
  const insert = (db: any, table: string, row: unknown[]) =>
    db.exec({ sql: `INSERT INTO ${table} VALUES (${row.map(() => '?').join(', ')})`, bind: row });
  const finish = (db: any): Uint8Array => {
    db.exec('ANALYZE; VACUUM');
    const bytes = sqlite3.capi.sqlite3_js_db_export(db.pointer);
    db.close();
    return bytes;
  };

  for (const m of modules) {
    const db = newDb('module');
    insert(db, 'module_info', [m.name, m.path, m.doc]);
    m.source.forEach((text, i) => insert(db, 'source_line', [i + 1, text]));
    const externs = new Set<string>();
    for (const [line, token, nth, target] of m.refs) {
      const col = columnOf(m.source[line - 1], token, nth);
      const def = m.decls.some((d) => d.name === target && d.nameAt?.[0] === line && d.nameAt[1] === token);
      insert(db, 'source_ref', [line, col, col + token.length, id(target), def ? 1 : 0]);
      if (declModule.get(target) !== m) externs.add(target);
    }
    for (const d of m.decls) {
      const nameCol = d.nameAt ? columnOf(m.source[d.nameAt[0] - 1], d.nameAt[1], 0) : null;
      insert(db, 'decl', [id(d.name), d.name, d.kind, d.visibility ?? 'public', d.noncomputable ? 1 : 0,
        ...d.range, d.nameAt?.[0] ?? null, nameCol, JSON.stringify(d.signature), d.docstring ?? null,
        JSON.stringify(d.attributes ?? []), d.parent ? id(d.parent) : null, d.generated ? 1 : 0]);
    }
    for (const d of m.decls) {
      for (const s of d.signature.spans) {
        if (s[2] !== 'const') continue;
        for (const [name, owner] of declModule) if (owner !== m && (id(name)) === s[3]) externs.add(name);
      }
    }
    const byStructure = new Map<string, number>();
    for (const f of m.fields ?? []) {
      const pos = byStructure.get(f.structure) ?? 0;
      byStructure.set(f.structure, pos + 1);
      insert(db, 'field', [id(f.structure), pos, f.name, id(f.projection), JSON.stringify(f.type), null]);
    }
    const byInductive = new Map<string, number>();
    for (const c of m.ctors ?? []) {
      const pos = byInductive.get(c.inductive) ?? 0;
      byInductive.set(c.inductive, pos + 1);
      insert(db, 'ctor', [id(c.inductive), pos, id(c.ctor)]);
    }
    for (const [declName, token, target] of m.docLinks ?? []) {
      const doc = m.decls.find((d) => d.name === declName)!.docstring!;
      const start = doc.indexOf(`\`${token}\``) + 1;
      insert(db, 'doc_link', [id(declName), start, start + token.length, id(target)]);
      if (declModule.get(target) !== m) externs.add(target);
    }
    for (const name of externs) {
      const d = declModule.get(name)!.decls.find((x) => x.name === name)!;
      insert(db, 'extern_decl', [id(name), name, d.kind, declModule.get(name)!.name]);
    }
    const file = path.join(dir, modulePath(m.name));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, finish(db));
  }

  const db = newDb('global');
  for (const m of modules) {
    const mid = id(m.name);
    insert(db, 'module', [mid, m.name, m.path, m.source.length, m.decls.length]);
    for (const imp of m.imports) insert(db, 'import', [mid, id(imp)]);
    for (const d of m.decls) {
      const did = id(d.name);
      insert(db, 'decl', [did, d.name, mid, d.kind, d.visibility ?? 'public', d.generated ? 1 : 0, d.range[0],
        d.signature.text, firstParagraph(d.docstring)]);
      db.exec({ sql: 'INSERT INTO name_fts(rowid, tokens) VALUES (?, ?)', bind: [did, nameTokens(d.name)] });
      if (d.docstring) db.exec({ sql: 'INSERT INTO doc_fts(rowid, doc) VALUES (?, ?)', bind: [did, d.docstring] });
    }
    for (const [i, text] of m.source.entries()) {
      db.exec({ sql: 'INSERT INTO module_line(module_id, line, text) VALUES (?, ?, ?)', bind: [mid, i + 1, text] });
    }
  }
  for (const d of deps) insert(db, 'dep', [id(d.src), id(d.dst), d.part]);
  insert(db, 'build', ['fixture-1', 'demo', '0000000', 'leanprover/lean4:v4.0.0',
    'https://example.com/demo/blob/0000000/{path}#L{line}']);
  for (const t of ['name_tri', 'source_tri']) db.exec(`INSERT INTO ${t}(${t}) VALUES ('rebuild')`);
  const bytes = finish(db);
  fs.mkdirSync(path.join(dir, GLOBAL_DIR), { recursive: true });
  splitIntoChunks(bytes).forEach((c, i) => fs.writeFileSync(path.join(dir, chunkPath(i)), c));
}

if (import.meta.main) {
  const out = process.argv[2];
  if (!out) {
    console.error('usage: node test/fixture.ts <out-dir>');
    process.exit(2);
  }
  await writeFixture(out);
  console.log(`wrote fixture D to ${out}`);
}
