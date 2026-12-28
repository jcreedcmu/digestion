// Fake data generator: writes a D (plans/data-format.md) from Lean source text.
// See plans/fake-data.md.
//
//   node fake/generate.ts --src ~/mathlib4 --include Mathlib/Order Mathlib/Logic --out web/fake-d
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Database } from '@sqlite.org/sqlite-wasm';
import { splitIntoChunks } from '../frontend/src/data/chunks.ts';
import { initSqlite } from '../frontend/src/data/node.ts';
import { checkFormat } from '../frontend/src/format/check.ts';
import { nameId } from '../frontend/src/format/ids.ts';
import { FORMAT_VERSION, GLOBAL_DIR, chunkPath, modulePath } from '../frontend/src/format/layout.ts';
import type { RichText, Span } from '../frontend/src/format/richtext.ts';
import { loadSchemas } from '../frontend/src/format/schema.ts';
import { lex, scanFile, type RawDecl, type Range, type ScannedFile, type Tok } from './scan.ts';

// --- Arguments ---

function parseArgs(argv: string[]) {
  const args: { src?: string; include: string[]; out?: string; buildId: string; project?: string } = {
    include: [], buildId: 'fake',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const take = () => argv[++i];
    if (a === '--src') args.src = take();
    else if (a === '--out') args.out = take();
    else if (a === '--build-id') args.buildId = take();
    else if (a === '--project') args.project = take();
    else if (a === '--include') while (argv[i + 1] && !argv[i + 1].startsWith('--')) args.include.push(take());
    else throw new Error(`unknown argument ${a}`);
  }
  if (!args.src || !args.out) {
    throw new Error('usage: generate.ts --src DIR [--include PATH...] --out DIR [--build-id ID] [--project NAME]');
  }
  if (args.include.length === 0) args.include.push('.');
  return args as Required<typeof args>;
}

function leanFiles(src: string, include: string[]): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    const abs = path.join(src, rel);
    const st = fs.statSync(abs);
    if (st.isDirectory()) {
      for (const e of fs.readdirSync(abs).sort()) if (!e.startsWith('.')) walk(path.join(rel, e));
    } else if (rel.endsWith('.lean')) out.push(rel);
  };
  for (const inc of include) walk(inc);
  return [...new Set(out)].sort();
}

// --- Scanning all files ---

type FileData = {
  module: string;
  path: string;
  src: string;
  lines: string[];
  toks: Tok[];
  scan: ScannedFile;
  decls: RawDecl[]; // with duplicates removed
};

function scanAll(src: string, files: string[]): { files: FileData[]; declModule: Map<string, string>; kinds: Map<string, string> } {
  const out: FileData[] = [];
  const declModule = new Map<string, string>();
  const kinds = new Map<string, string>();
  let dups = 0;
  for (const rel of files) {
    const text = fs.readFileSync(path.join(src, rel), 'utf8');
    const toks = lex(text);
    const scan = scanFile(toks);
    const module = rel.replace(/\.lean$/, '').split(path.sep).join('.');
    const decls: RawDecl[] = [];
    for (const d of scan.decls) {
      if (declModule.has(d.name)) {
        dups++;
        continue;
      }
      declModule.set(d.name, module);
      kinds.set(d.name, d.kind);
      decls.push(d);
    }
    out.push({ module, path: rel.split(path.sep).join('/'), src: text, lines: text.split('\n').map((l) => l.replace(/\r$/, '')), toks, scan, decls });
  }
  if (dups) console.log(`skipped ${dups} declarations whose names were already taken`);
  return { files: out, declModule, kinds };
}

// --- Name resolution ---

// Resolves `name` as Lean would, approximately: the namespace and each of its
// parents, then opened namespaces, then the root.
function resolver(known: Map<string, string>) {
  return (name: string, ns: string[], opens: string[]): string | undefined => {
    if (name.startsWith('_root_.')) return known.has(name.slice(7)) ? name.slice(7) : undefined;
    for (let i = ns.length; i > 0; i--) {
      const cand = `${ns.slice(0, i).join('.')}.${name}`;
      if (known.has(cand)) return cand;
    }
    for (const o of opens) {
      const cand = `${o}.${name}`;
      if (known.has(cand)) return cand;
    }
    return known.has(name) ? name : undefined;
  };
}

// --- Rich text ---

const BINDER_KEYWORDS = new Set(['∀', '∃', '∃!', 'fun', 'λ', '∑', '∏', '⋃', '⋂', '⨆', '⨅']);
const BRACKETS = new Set(['(', '{', '[', '⦃']);

// Rich text for `prefix` followed by the tokens in `r`, with const spans for
// tokens that resolve and bvar spans for binders and their uses.
function richText(file: FileData, prefix: string, r: Range, resolve: (t: Tok) => number | undefined): { rt: RichText; consts: number[] } {
  const toks = file.toks.slice(r.from, r.to);
  // Binder names: identifiers before ':' just inside a bracket, or right after a binder keyword.
  const binders = new Map<string, number>();
  const addBinder = (t: Tok) => {
    if (t.text !== '_' && !binders.has(t.text)) binders.set(t.text, binders.size);
  };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.kind === 'sym' && BRACKETS.has(t.text)) {
      let j = i + 1;
      while (toks[j]?.kind === 'ident') j++;
      if (j > i + 1 && toks[j]?.text === ':') for (let k = i + 1; k < j; k++) addBinder(toks[k]);
    } else if (BINDER_KEYWORDS.has(t.text)) {
      for (let j = i + 1; toks[j]?.kind === 'ident'; j++) addBinder(toks[j]);
    }
  }
  let text = prefix;
  const spans: Span[] = [];
  const consts: number[] = [];
  toks.forEach((t, i) => {
    if (i === 0 ? text.length > 0 : t.start > toks[i - 1].end) text += ' ';
    const at = text.length;
    text += t.text.replace(/\s+/g, ' ');
    if (t.kind !== 'ident') return;
    const b = binders.get(t.text);
    if (b !== undefined) spans.push([at, text.length, 'bvar', b]);
    else {
      const id = resolve(t);
      if (id !== undefined) {
        spans.push([at, text.length, 'const', id]);
        consts.push(id);
      }
    }
  });
  return { rt: { text, spans }, consts };
}

// --- Main ---

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const files = leanFiles(args.src, args.include);
  console.log(`${files.length} source files`);
  const { files: data, declModule, kinds } = scanAll(args.src, files);
  const resolveName = resolver(declModule);
  const moduleNames = new Set(data.map((f) => f.module));

  const ids = new Map<number, string>();
  const idOf = (name: string) => {
    const id = nameId(name);
    const prev = ids.get(id);
    if (prev !== undefined && prev !== name) throw new Error(`id collision: ${prev} and ${name}`);
    ids.set(id, name);
    return id;
  };

  const sqlite3 = await initSqlite();
  const schemas = loadSchemas();
  const exportDb = (db: Database) => sqlite3.capi.sqlite3_js_db_export(db.pointer!);

  fs.mkdirSync(args.out, { recursive: true });
  for (const sub of [GLOBAL_DIR, 'modules']) fs.rmSync(path.join(args.out, sub), { recursive: true, force: true });

  const g = new sqlite3.oo1.DB(':memory:');
  g.exec(schemas.global);
  g.exec(`PRAGMA user_version = ${FORMAT_VERSION}`);
  g.exec('BEGIN');
  const gIns = (sql: string) => g.prepare(sql);
  const gModule = gIns('INSERT INTO module VALUES (?, ?, ?, ?, ?)');
  const gImport = gIns('INSERT OR IGNORE INTO import VALUES (?, ?)');
  const gDecl = gIns('INSERT INTO decl VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const gDep = gIns('INSERT OR IGNORE INTO dep VALUES (?, ?, ?)');
  const gInstance = gIns('INSERT OR IGNORE INTO instance VALUES (?, ?)');
  const gNameFts = gIns('INSERT INTO name_fts(rowid, tokens) VALUES (?, ?)');
  const gDocFts = gIns('INSERT INTO doc_fts(rowid, doc) VALUES (?, ?)');
  const gLine = gIns('INSERT INTO module_line(module_id, line, text) VALUES (?, ?, ?)');

  for (const f of data) {
    const moduleId = idOf(f.module);
    const m = new sqlite3.oo1.DB(':memory:');
    m.exec(schemas.module);
    m.exec(`PRAGMA user_version = ${FORMAT_VERSION}`);
    m.exec('BEGIN');
    const extern = new Set<string>();
    const refId = (name: string) => {
      if (declModule.get(name) !== f.module) extern.add(name);
      return idOf(name);
    };

    // Module docs and their links.
    const docLinks: [number, number, number, number][] = [];
    const linksIn = (declId: number, doc: string, ns: string[], opens: string[], base: number) => {
      for (const mt of doc.matchAll(/(?<!`)`([^`\n]+)`(?!`)/g)) {
        const name = resolveName(mt[1].trim(), ns, opens);
        if (name) docLinks.push([declId, base + mt.index, base + mt.index + mt[0].length, refId(name)]);
      }
    };
    const docText = (t: Tok) => t.text.slice(3, -2).trim();
    let moduleDoc = '';
    for (const md of f.scan.moduleDocs) {
      if (moduleDoc) moduleDoc += '\n\n';
      const d = docText(md.tok);
      linksIn(0, d, md.ns, md.opens, moduleDoc.length);
      moduleDoc += d;
    }
    m.exec({ sql: 'INSERT INTO module_info VALUES (?, ?, ?)', bind: [f.module, f.path, moduleDoc || null] });

    const sl = m.prepare('INSERT INTO source_line VALUES (?, ?)');
    f.lines.forEach((text, i) => {
      sl.bind([i + 1, text]).stepReset();
      gLine.bind([moduleId, i + 1, text]).stepReset();
    });
    sl.finalize();

    // Source references, keyed by token index so overlapping ranges count once.
    const sourceRefs = new Map<number, { id: number; isDef: boolean }>();
    const insDecl = m.prepare('INSERT INTO decl VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const insField = m.prepare('INSERT INTO field VALUES (?, ?, ?, ?, ?, ?)');
    const insCtor = m.prepare('INSERT INTO ctor VALUES (?, ?, ?)');
    const lastTok = (r: Range) => f.toks[Math.max(r.from, r.to - 1)];
    const endPos = (t: Tok) => {
      const nl = t.text.lastIndexOf('\n');
      if (nl < 0) return { line: t.line, col: t.col + t.text.length };
      return { line: t.line + t.text.split('\n').length - 1, col: t.text.length - nl - 1 };
    };

    for (const d of f.decls) {
      const id = idOf(d.name);
      const resolveTok = (t: Tok) => {
        const name = resolveName(t.text, d.ns, d.opens);
        return name === undefined || name === d.name ? undefined : refId(name);
      };
      const sig = richText(f, d.prefix, d.sig, resolveTok);
      const typeDeps = new Set(sig.consts);
      const valueDeps = new Set<number>();

      // Source references and value dependencies over the whole command,
      // except for generated declarations, whose range lies inside their parent's.
      if (!d.generated && d.kind !== 'ctor') {
        for (let i = d.cmd.from; i < d.cmd.to; i++) {
          const t = f.toks[i];
          if (t.kind !== 'ident' || sourceRefs.has(i)) continue;
          const tid = resolveTok(t);
          if (tid === undefined) continue;
          sourceRefs.set(i, { id: tid, isDef: false });
          if (i >= d.sig.to && !typeDeps.has(tid)) valueDeps.add(tid);
        }
      }
      sourceRefs.set(d.nameTok, { id, isDef: true });
      for (const dst of typeDeps) gDep.bind([id, dst, 'type']).stepReset();
      for (const dst of valueDeps) gDep.bind([id, dst, 'value']).stepReset();

      if (d.kind === 'instance') {
        // The class: the first constant after the signature's colon at depth 0.
        const colon = f.toks.slice(d.sig.from, d.sig.to).findIndex((t) => t.text === ':');
        if (colon >= 0) {
          for (let i = d.sig.from + colon + 1; i < d.sig.to; i++) {
            const cid = f.toks[i].kind === 'ident' ? resolveTok(f.toks[i]) : undefined;
            if (cid !== undefined) {
              if (kinds.get(ids.get(cid)!) === 'class') gInstance.bind([cid, id]).stepReset();
              break;
            }
          }
        }
      }

      const doc = d.doc ? docText(d.doc) : null;
      if (doc) linksIn(id, doc, d.ns, d.opens, 0);
      const start = d.doc ?? f.toks[d.cmd.from];
      const end = endPos(lastTok(d.cmd));
      const nameTok = f.toks[d.nameTok];
      const parentId = d.parent === null ? null : idOf(d.parent);
      insDecl.bind([
        id, d.name, d.kind, d.visibility, d.noncomputable ? 1 : 0,
        start.line, start.col, end.line, end.col, nameTok.line, nameTok.col,
        JSON.stringify(sig.rt), doc, JSON.stringify(d.attributes), parentId, d.generated ? 1 : 0,
      ]).stepReset();

      d.fields.forEach((fl, i) => {
        const t = richText(f, '', fl.type, resolveTok);
        insField.bind([id, i, fl.name, idOf(`${d.name}.${fl.name}`), JSON.stringify(t.rt), null]).stepReset();
      });
      d.ctors.forEach((ct, i) => insCtor.bind([id, i, idOf(`${d.name}.${ct.name}`)]).stepReset());

      gDecl.bind([
        id, d.name, moduleId, d.kind, d.visibility, d.generated ? 1 : 0, start.line, sig.rt.text,
        doc ? doc.split(/\n\s*\n/)[0].trim() : null,
      ]).stepReset();
      gNameFts.bind([id, nameTokens(d.name)]).stepReset();
      if (doc) gDocFts.bind([id, doc]).stepReset();
    }
    insDecl.finalize();
    insField.finalize();
    insCtor.finalize();

    const sr = m.prepare('INSERT INTO source_ref VALUES (?, ?, ?, ?, ?)');
    for (const [i, r] of sourceRefs) {
      const t = f.toks[i];
      sr.bind([t.line, t.col, t.col + t.text.length, r.id, r.isDef ? 1 : 0]).stepReset();
    }
    sr.finalize();
    const dl = m.prepare('INSERT OR IGNORE INTO doc_link VALUES (?, ?, ?, ?)');
    for (const row of docLinks) dl.bind(row).stepReset();
    dl.finalize();
    const ex = m.prepare('INSERT INTO extern_decl VALUES (?, ?, ?, ?)');
    for (const name of extern) ex.bind([idOf(name), name, kinds.get(name)!, declModule.get(name)!]).stepReset();
    ex.finalize();
    m.exec('COMMIT');
    m.exec('ANALYZE; VACUUM');

    const file = path.join(args.out, modulePath(f.module));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, exportDb(m));
    m.close();

    gModule.bind([moduleId, f.module, f.path, f.lines.length, f.decls.length]).stepReset();
    for (const imp of f.scan.imports) if (moduleNames.has(imp)) gImport.bind([moduleId, idOf(imp)]).stepReset();
  }

  for (const st of [gModule, gImport, gDecl, gDep, gInstance, gNameFts, gDocFts, gLine]) st.finalize();
  g.exec({
    sql: 'INSERT INTO build VALUES (?, ?, ?, ?, NULL)',
    bind: [args.buildId, args.project ?? path.basename(path.resolve(args.src)), gitRev(args.src), toolchain(args.src)],
  });
  for (const t of ['name_tri', 'source_tri']) g.exec(`INSERT INTO ${t}(${t}) VALUES ('rebuild')`);
  for (const t of ['name_fts', 'doc_fts', 'name_tri', 'source_tri']) g.exec(`INSERT INTO ${t}(${t}) VALUES ('optimize')`);
  g.exec('COMMIT');
  g.exec('ANALYZE; VACUUM');
  const bytes = exportDb(g);
  g.close();
  const chunks = splitIntoChunks(bytes);
  fs.mkdirSync(path.join(args.out, GLOBAL_DIR), { recursive: true });
  chunks.forEach((c, i) => fs.writeFileSync(path.join(args.out, chunkPath(i)), c));
  console.log(`global database: ${bytes.length} bytes in ${chunks.length} chunks; ${ids.size} names`);

  const problems = await checkFormat(args.out);
  if (problems.length) {
    for (const p of problems) console.error(`checkFormat: ${p}`);
    process.exit(1);
  }
  console.log(`wrote ${args.out}; checkFormat found no problems`);
}

// Name tokens for identifier search: split on '.', '_' and lowerCamelCase boundaries.
function nameTokens(name: string): string {
  return name.split(/[._]/).flatMap((p) => p.split(/(?<=[\p{Ll}\p{N}])(?=\p{Lu})/u)).filter(Boolean).join(' ');
}

function gitRev(src: string): string {
  try {
    return execFileSync('git', ['-C', src, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'unknown';
  }
}

function toolchain(src: string): string {
  try {
    return fs.readFileSync(path.join(src, 'lean-toolchain'), 'utf8').trim();
  } catch {
    return 'unknown';
  }
}

await main();
