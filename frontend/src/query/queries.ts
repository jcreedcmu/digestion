// The query module: every feature of the frontend as a named query over D. This is the
// only code that writes SQL. Each query returns plain JSON-serializable data, and every
// query over the global database that returns a list takes a limit.

import { Data, UnknownModuleError } from '../data/data.ts';
import { docMatchExpression, nameMatchExpression, quoteFts } from './search.ts';
import type {
  Decl, DeclListing, DeclLocation, DeclRef, DepPart, DocLink, Field, ModuleDecls, ModuleSource,
  ModuleSummary, Page, SourceHit, SourceRef,
} from './types.ts';

export interface LimitOpts {
  limit?: number;
}

export interface DepOpts extends LimitOpts {
  /** Only edges of this part; both when omitted. */
  part?: DepPart;
}

const DEFAULT_LIMIT = 50;

const LISTING_COLUMNS = `d.id, d.name, d.kind, m.name AS module, d.visibility, d.is_generated AS isGenerated,
  d.start_line AS startLine, d.signature_text AS signatureText, d.doc_summary AS docSummary`;

interface DeclRow {
  id: number; name: string; kind: string; visibility: string; noncomputable: number;
  startLine: number; startCol: number; endLine: number; endCol: number;
  nameLine: number | null; nameCol: number | null; signature: string; docstring: string | null;
  attributes: string; parentId: number | null; isGenerated: number;
}

const DECL_COLUMNS = `id, name, kind, visibility, noncomputable, start_line AS startLine, start_col AS startCol,
  end_line AS endLine, end_col AS endCol, name_line AS nameLine, name_col AS nameCol, signature, docstring,
  attributes, parent_id AS parentId, is_generated AS isGenerated`;

function listing(row: DeclListing & { isGenerated: unknown }): DeclListing {
  return { ...row, isGenerated: !!row.isGenerated };
}

function page<T>(rows: T[], limit: number): Page<T> {
  return { items: rows.slice(0, limit), more: rows.length > limit };
}

export class Queries {
  readonly data: Data;

  constructor(data: Data) {
    this.data = data;
  }

  /** Information about this build of D. */
  build() {
    return this.data.build;
  }

  /** Every module, ordered by name. Not limited: the overview shows the whole module tree. */
  moduleList(): ModuleSummary[] {
    return this.data.all(`SELECT id, name, path, n_lines AS nLines, n_decls AS nDecls
      FROM global.module ORDER BY name`);
  }

  /** The source text of a module and every identifier occurrence in it, or null for an unknown module. */
  async moduleSource(module: string): Promise<ModuleSource | null> {
    return this.inModule(module, (s) => ({
      lines: this.data.all<{ text: string }>(`SELECT text FROM ${s}.source_line ORDER BY line`).map((r) => r.text),
      refs: this.data.all<SourceRef & { isDef: unknown }>(`SELECT line, col_start AS colStart, col_end AS colEnd,
          decl_id AS declId, is_def AS isDef FROM ${s}.source_ref ORDER BY line, col_start`)
        .map((r) => ({ ...r, isDef: !!r.isDef })),
    }));
  }

  /** Everything needed to display a module's declarations, or null for an unknown module. */
  async moduleDecls(module: string): Promise<ModuleDecls | null> {
    return this.inModule(module, (s) => {
      const info = this.data.get<{ name: string; path: string; moduleDoc: string | null }>(
        `SELECT name, path, module_doc AS moduleDoc FROM ${s}.module_info`)!;
      const names: Record<number, DeclRef> = {};
      for (const r of this.data.all<DeclRef>(`SELECT id, name, kind, ? AS module FROM ${s}.decl
          UNION ALL SELECT id, name, kind, module FROM ${s}.extern_decl`, [module])) {
        names[r.id] = { ...r };
      }
      return {
        ...info,
        moduleDocLinks: this.docLinks(s, 0),
        decls: this.readDecls(s, '1 ORDER BY start_line, start_col'),
        names,
      };
    });
  }

  /** A declaration and its module, or null if there is no declaration of that name. */
  async declByName(name: string): Promise<DeclLocation | null> {
    const row = this.data.get<{ module: string }>(`SELECT m.name AS module FROM global.decl d
      JOIN global.module m ON m.id = d.module_id WHERE d.name = ?`, [name]);
    if (!row) return null;
    return this.inModule(row.module, (s) => {
      const [decl] = this.readDecls(s, 'name = ?', [name]);
      return decl ? { module: row.module, decl } : null;
    });
  }

  /**
   * The innermost declaration whose source range contains a position (1-based line,
   * 0-based UTF-16 column), or null. Generated declarations are skipped unless asked for.
   */
  async declAt(module: string, line: number, col: number, opts: { includeGenerated?: boolean } = {}):
      Promise<DeclRef | null> {
    return this.inModule(module, (s) => this.data.get<DeclRef>(`SELECT id, name, kind, ? AS module FROM ${s}.decl
      WHERE (start_line, start_col) <= (?, ?) AND (end_line, end_col) >= (?, ?)
        ${opts.includeGenerated ? '' : 'AND NOT is_generated'}
      ORDER BY start_line DESC, start_col DESC LIMIT 1`, [module, line, col, line, col]) ?? null);
  }

  /** The declarations referred to by the identifier occurrences at a source position. */
  async refsAt(module: string, line: number, col: number): Promise<DeclRef[]> {
    return (await this.inModule(module, (s) => this.data.all<DeclRef>(`SELECT r.decl_id AS id,
        coalesce(d.name, e.name) AS name, coalesce(d.kind, e.kind) AS kind,
        CASE WHEN d.id IS NULL THEN e.module ELSE ? END AS module
      FROM ${s}.source_ref r LEFT JOIN ${s}.decl d ON d.id = r.decl_id LEFT JOIN ${s}.extern_decl e ON e.id = r.decl_id
      WHERE r.line = ? AND r.col_start <= ? AND ? < r.col_end
      ORDER BY r.col_start`, [module, line, col, col]))) ?? [];
  }

  /** Listings of declarations by id, from the global database, in the order given; unknown ids are left out. */
  declListings(ids: number[]): DeclListing[] {
    if (ids.length === 0) return [];
    const rows = this.data.all<DeclListing>(`SELECT ${LISTING_COLUMNS} FROM global.decl d
      JOIN global.module m ON m.id = d.module_id WHERE d.id IN (${ids.map(() => '?').join(',')})`, ids);
    const byId = new Map(rows.map((r) => [r.id, listing(r)]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  /**
   * Declarations that use `name` (edges of `global.dep` into it), sorted by name within
   * the page returned, or null if there is no such declaration.
   */
  findReferences(name: string, opts: DepOpts = {}): Page<DeclListing & { part: DepPart }> | null {
    return this.depQuery(name, 'dst_id', 'src_id', opts);
  }

  /** Declarations that `name` uses directly, sorted by name within the page returned, or null. */
  dependencies(name: string, opts: DepOpts = {}): Page<DeclListing & { part: DepPart }> | null {
    return this.depQuery(name, 'src_id', 'dst_id', opts);
  }

  /**
   * Identifier search. An exact match comes first, then names whose tokens start with the
   * query's tokens (best first), then names containing the query as a substring.
   */
  searchNames(q: string, opts: LimitOpts = {}): Page<DeclListing> {
    const limit = opts.limit ?? DEFAULT_LIMIT;
    const query = q.trim();
    if (!query) return { items: [], more: false };
    const seen = new Set<number>();
    const out: DeclListing[] = [];
    const add = (rows: DeclListing[]) => {
      for (const r of rows) if (!seen.has(r.id)) { seen.add(r.id); out.push(listing(r)); }
    };
    add(this.data.all(`SELECT ${LISTING_COLUMNS} FROM global.decl d JOIN global.module m ON m.id = d.module_id
      WHERE d.name = ?`, [query]));
    const match = nameMatchExpression(query);
    if (match) {
      add(this.data.all(`SELECT ${LISTING_COLUMNS}
        FROM (SELECT rowid, rank FROM global.name_fts WHERE name_fts MATCH ? ORDER BY rank LIMIT ?) f
        JOIN global.decl d ON d.id = f.rowid JOIN global.module m ON m.id = d.module_id
        ORDER BY d.is_generated, f.rank, length(d.name)`, [match, limit + 1]));
    }
    if (out.length <= limit && [...query].length >= 3) {
      add(this.data.all(`SELECT ${LISTING_COLUMNS}
        FROM (SELECT rowid FROM global.name_tri WHERE name_tri MATCH ? LIMIT ?) t
        JOIN global.decl d ON d.id = t.rowid JOIN global.module m ON m.id = d.module_id
        ORDER BY d.is_generated, length(d.name)`, [quoteFts(query), limit + 1]));
    }
    return page(out, limit);
  }

  /** Docstring search, with stemming, stopword removal and prefix expansion, best first. */
  searchDocs(q: string, opts: LimitOpts = {}): Page<DeclListing> {
    const limit = opts.limit ?? DEFAULT_LIMIT;
    const match = docMatchExpression(q);
    if (!match) return { items: [], more: false };
    const rows = this.data.all<DeclListing>(`SELECT ${LISTING_COLUMNS}
      FROM (SELECT rowid, rank FROM global.doc_fts WHERE doc_fts MATCH ? ORDER BY rank LIMIT ?) f
      JOIN global.decl d ON d.id = f.rowid JOIN global.module m ON m.id = d.module_id
      ORDER BY f.rank`, [match, limit + 1]);
    return page(rows.map(listing), limit);
  }

  /** Source lines containing `q` as a substring (at least 3 characters), in module order. */
  searchSource(q: string, opts: LimitOpts = {}): Page<SourceHit> {
    const limit = opts.limit ?? DEFAULT_LIMIT;
    if ([...q].length < 3) return { items: [], more: false };
    const rows = this.data.all<SourceHit>(`SELECT m.name AS module, l.line, l.text
      FROM (SELECT rowid FROM global.source_tri WHERE source_tri MATCH ? ORDER BY rowid LIMIT ?) t
      JOIN global.module_line l ON l.id = t.rowid JOIN global.module m ON m.id = l.module_id
      ORDER BY l.id`, [quoteFts(q), limit + 1]);
    return page(rows, limit);
  }

  private depQuery(name: string, from: string, to: string, opts: DepOpts):
      Page<DeclListing & { part: DepPart }> | null {
    const limit = opts.limit ?? 200;
    const decl = this.data.get<{ id: number }>('SELECT id FROM global.decl WHERE name = ?', [name]);
    if (!decl) return null;
    const rows = this.data.all<DeclListing & { part: DepPart }>(`SELECT ${LISTING_COLUMNS}, e.part
      FROM (SELECT ${to} AS id, part FROM global.dep WHERE ${from} = ? ${opts.part ? 'AND part = ?' : ''} LIMIT ?) e
      JOIN global.decl d ON d.id = e.id JOIN global.module m ON m.id = d.module_id`,
      opts.part ? [decl.id, opts.part, limit + 1] : [decl.id, limit + 1]);
    const result = page(rows.map((r) => ({ ...listing(r), part: r.part })), limit);
    result.items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return result;
  }

  private async inModule<T>(module: string, fn: (schema: string) => T): Promise<T | null> {
    try {
      return await this.data.withModules([module], ([s]) => fn(s));
    } catch (e) {
      if (e instanceof UnknownModuleError) return null;
      throw e;
    }
  }

  private docLinks(schema: string, declId: number): DocLink[] {
    return this.data.all(`SELECT start_offset AS start, end_offset AS "end", target_id AS targetId
      FROM ${schema}.doc_link WHERE decl_id = ? ORDER BY start_offset`, [declId]);
  }

  /** Declarations of the module attached as `schema` matching `where`, with their fields, constructors and doc links. */
  private readDecls(schema: string, where: string, bind: (string | number)[] = []): Decl[] {
    return this.data.all<DeclRow>(`SELECT ${DECL_COLUMNS} FROM ${schema}.decl WHERE ${where}`, bind).map((r) => ({
      ...r,
      noncomputable: !!r.noncomputable,
      isGenerated: !!r.isGenerated,
      signature: JSON.parse(r.signature),
      attributes: JSON.parse(r.attributes),
      docLinks: r.docstring ? this.docLinks(schema, r.id) : [],
      fields: this.data.all<Field & { type: string }>(`SELECT position, name, projection_id AS projectionId, type,
          inherited_from AS inheritedFrom FROM ${schema}.field WHERE structure_id = ? ORDER BY position`, [r.id])
        .map((f) => ({ ...f, type: JSON.parse(f.type) })),
      ctors: this.data.all<{ id: number }>(`SELECT ctor_id AS id FROM ${schema}.ctor WHERE inductive_id = ?
          ORDER BY position`, [r.id]).map((c) => c.id),
    }));
  }
}
