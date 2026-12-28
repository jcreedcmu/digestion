// A textual scanner for Lean source: tokens, commands, namespaces and the
// declarations a file defines. It does not parse terms. See plans/fake-data.md.

export type TokKind = 'ident' | 'sym' | 'str' | 'num' | 'doc' | 'moddoc';

export type Tok = {
  kind: TokKind;
  text: string;
  start: number; // UTF-16 offset into the file
  end: number;
  line: number; // 1-based
  col: number; // UTF-16 column, 0-based
  lineStart: boolean; // first token on its line
};

const isIdStart = (ch: string) => ch === '«' || (/[\p{L}_]/u.test(ch) && !'λΠΣ'.includes(ch));
const isIdRest = (ch: string) => /[\p{L}\p{N}_'!?]/u.test(ch) && !'λΠΣ'.includes(ch);

const OPEN = new Set(['(', '[', '{', '⟨', '⦃', '⟦', '@[']);
const CLOSE = new Set([')', ']', '}', '⟩', '⦄', '⟧']);

export function lex(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  let line = 1;
  let lineOff = 0;
  let lineStart = true;
  // Advances over src[i..j), counting newlines.
  const advance = (j: number) => {
    for (; i < j; i++) {
      if (src[i] === '\n') {
        line++;
        lineOff = i + 1;
        lineStart = true;
      }
    }
  };
  const push = (kind: TokKind, j: number) => {
    toks.push({ kind, text: src.slice(i, j), start: i, end: j, line, col: i - lineOff, lineStart });
    lineStart = false;
    advance(j);
  };
  // End of a nested /- -/ comment starting at i.
  const blockEnd = (from: number) => {
    let depth = 0;
    let j = from;
    while (j < src.length) {
      if (src.startsWith('/-', j)) {
        depth++;
        j += 2;
      } else if (src.startsWith('-/', j)) {
        depth--;
        j += 2;
        if (depth === 0) return j;
      } else j++;
    }
    return j;
  };

  while (i < src.length) {
    const c = src[i];
    if (c === '\n' || c === ' ' || c === '\t' || c === '\r') {
      advance(i + 1);
    } else if (src.startsWith('--', i)) {
      const j = src.indexOf('\n', i);
      advance(j < 0 ? src.length : j);
    } else if (src.startsWith('/-', i)) {
      const j = blockEnd(i);
      if (src.startsWith('/--', i) && !src.startsWith('/--/', i)) push('doc', j);
      else if (src.startsWith('/-!', i)) push('moddoc', j);
      else advance(j);
    } else if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
      push('str', Math.min(j + 1, src.length));
    } else if (c === "'" && /^'(\\[^']{1,8}|[^\\'\n])'/u.test(src.slice(i, i + 12))) {
      const m = src.slice(i, i + 12).match(/^'(\\[^']{1,8}|[^\\'\n])'/u)!;
      push('str', i + m[0].length);
    } else if (isIdStart(String.fromCodePoint(src.codePointAt(i)!))) {
      let j = i;
      for (;;) {
        if (src[j] === '«') {
          const k = src.indexOf('»', j);
          j = k < 0 ? src.length : k + 1;
        } else {
          while (j < src.length) {
            const ch = String.fromCodePoint(src.codePointAt(j)!);
            if (!isIdRest(ch)) break;
            j += ch.length;
          }
        }
        if (src[j] === '.' && j + 1 < src.length && isIdStart(String.fromCodePoint(src.codePointAt(j + 1)!))) j++;
        else break;
      }
      push('ident', j);
    } else if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < src.length && /[0-9a-fA-FxXob_]/.test(src[j])) j++;
      push('num', j);
    } else if (src.startsWith(':=', i) || src.startsWith('@[', i)) {
      push('sym', i + 2);
    } else {
      push('sym', i + String.fromCodePoint(src.codePointAt(i)!).length);
    }
  }
  return toks;
}

// --- Commands and declarations ---

const COMMAND_WORDS = new Set([
  'theorem', 'lemma', 'def', 'abbrev', 'instance', 'structure', 'class', 'inductive', 'opaque', 'axiom',
  'example', 'namespace', 'section', 'end', 'open', 'variable', 'universe', 'import', 'set_option',
  'attribute', 'noncomputable', 'private', 'protected', 'partial', 'unsafe', 'macro', 'macro_rules',
  'syntax', 'notation', 'infix', 'infixl', 'infixr', 'prefix', 'postfix', 'elab', 'elab_rules', 'alias',
  'initialize', 'deriving', 'scoped', 'local', 'export', 'mutual', 'add_decl_doc', 'library_note',
  'irreducible_def', 'register_option', 'declare_syntax_cat', 'assert_not_exists', 'suppress_compilation',
  'module', 'public', 'meta',
]);
const MODIFIERS = new Set(['private', 'protected', 'public', 'meta', 'noncomputable', 'partial', 'unsafe', 'nonrec']);
const DECL_KINDS: Record<string, string> = {
  theorem: 'theorem', lemma: 'theorem', def: 'def', abbrev: 'abbrev', instance: 'instance',
  structure: 'structure', class: 'class', inductive: 'inductive',
};

const isCommandStart = (t: Tok, next: Tok | undefined) =>
  t.col === 0 &&
  (t.kind === 'doc' || t.kind === 'moddoc' || (t.kind === 'sym' && t.text === '@[') ||
    (t.kind === 'ident' && COMMAND_WORDS.has(t.text)) ||
    (t.kind === 'sym' && t.text === '#' && next?.kind === 'ident' && next.start === t.end));

// Index just past the bracket group opened at toks[i].
function skipGroup(toks: Tok[], i: number): number {
  let depth = 0;
  for (let j = i; j < toks.length; j++) {
    if (toks[j].kind !== 'sym') continue;
    if (OPEN.has(toks[j].text)) depth++;
    else if (CLOSE.has(toks[j].text) && --depth === 0) return j + 1;
  }
  return toks.length;
}

export type Range = { from: number; to: number }; // token indices, `to` exclusive

export type RawDecl = {
  name: string;
  kind: string;
  visibility: 'public' | 'protected' | 'private';
  noncomputable: boolean;
  attributes: string[];
  doc: Tok | null;
  cmd: Range; // the whole command
  nameTok: number;
  sig: Range; // tokens of the signature after the name
  prefix: string; // e.g. "theorem Foo.bar"
  ns: string[]; // namespace used to resolve names in this declaration
  opens: string[];
  parent: string | null;
  generated: boolean;
  fields: { name: string; nameTok: number; type: Range }[];
  ctors: { name: string; nameTok: number; type: Range }[];
};

export type ScannedFile = {
  imports: string[];
  moduleDocs: { tok: Tok; ns: string[]; opens: string[] }[];
  decls: RawDecl[];
};

type Scope = { ns: string[]; opens: string[] };

export function scanFile(toks: Tok[]): ScannedFile {
  // Command boundaries; a command made only of a docstring, attributes and
  // modifiers is joined to the one after it.
  const isPrefixOnly = (from: number, to: number) => {
    for (let j = from; j < to; j++) {
      const t = toks[j];
      if (t.text === '@[') j = skipGroup(toks, j) - 1;
      else if (t.kind !== 'doc' && !MODIFIERS.has(t.text)) return false;
    }
    return true;
  };
  const starts: number[] = [];
  for (let i = 0; i < toks.length; i++) {
    if (!isCommandStart(toks[i], toks[i + 1])) continue;
    const last = starts.at(-1);
    if (last === undefined || toks[last].kind === 'moddoc' || !isPrefixOnly(last, i)) starts.push(i);
  }

  const out: ScannedFile = { imports: [], moduleDocs: [], decls: [] };
  const scopes: Scope[] = [{ ns: [], opens: [] }];
  const curNs = () => scopes.flatMap((s) => s.ns);
  const curOpens = () => scopes.flatMap((s) => s.opens);

  for (let c = 0; c < starts.length; c++) {
    const cmd: Range = { from: starts[c], to: c + 1 < starts.length ? starts[c + 1] : toks.length };
    let i = cmd.from;
    if (toks[i].kind === 'moddoc') {
      out.moduleDocs.push({ tok: toks[i], ns: curNs(), opens: curOpens() });
      continue;
    }
    let doc: Tok | null = null;
    const attributes: string[] = [];
    const mods = new Set<string>();
    for (; i < cmd.to; i++) {
      const t = toks[i];
      if (t.kind === 'doc') doc = t;
      else if (t.text === '@[') {
        const j = skipGroup(toks, i);
        const inner = toks.slice(i + 1, j - 1);
        let cur: string[] = [];
        for (const a of inner) {
          if (a.text === ',') {
            if (cur.length) attributes.push(cur.join(' '));
            cur = [];
          } else cur.push(a.text);
        }
        if (cur.length) attributes.push(cur.join(' '));
        i = j - 1;
      } else if (MODIFIERS.has(t.text)) mods.add(t.text);
      else break;
    }
    if (i >= cmd.to) continue;
    const kw = toks[i];
    const rest = toks.slice(i + 1, cmd.to);

    if (kw.text === 'namespace' && rest[0]?.kind === 'ident') {
      scopes.push({ ns: rest[0].text.split('.'), opens: [] });
    } else if (kw.text === 'section') {
      scopes.push({ ns: [], opens: [] });
    } else if (kw.text === 'end') {
      if (scopes.length > 1) scopes.pop();
    } else if (kw.text === 'open') {
      const skip = new Set(['scoped', 'hiding', 'renaming', 'in']);
      scopes[scopes.length - 1].opens.push(...rest.filter((t) => t.kind === 'ident' && !skip.has(t.text)).map((t) => t.text));
    } else if (kw.text === 'import') {
      out.imports.push(...rest.filter((t) => t.kind === 'ident').map((t) => t.text));
    } else if (kw.kind === 'ident' && kw.text in DECL_KINDS) {
      let kind = DECL_KINDS[kw.text];
      let k = i + 1;
      if (kw.text === 'class' && toks[k]?.text === 'inductive') k++;
      const isInductive = kw.text === 'inductive' || (kw.text === 'class' && toks[k - 1].text === 'inductive');
      if (kind === 'instance' && toks[k]?.text === '(' && toks[k + 1]?.text === 'priority') k = skipGroup(toks, k);
      if (k >= cmd.to || toks[k].kind !== 'ident') continue; // anonymous instance, or not understood
      const raw = toks[k].text;
      const absolute = raw.startsWith('_root_.');
      const local = absolute ? raw.slice('_root_.'.length) : raw;
      const name = absolute ? local : [...curNs(), local].join('.');
      const nameTok = k;
      // The signature ends at := , where, | or deriving at bracket depth 0.
      let depth = 0;
      let sigEnd = cmd.to;
      for (let j = k + 1; j < cmd.to; j++) {
        const t = toks[j];
        if (t.kind === 'sym' && OPEN.has(t.text)) depth++;
        else if (t.kind === 'sym' && CLOSE.has(t.text)) depth--;
        else if (depth === 0 && (t.text === ':=' || t.text === '|' || t.text === 'where' || t.text === 'deriving')) {
          sigEnd = j;
          break;
        }
      }
      const visibility = mods.has('private') ? 'private' : mods.has('protected') ? 'protected' : 'public';
      const ns = name.split('.').slice(0, -1);
      const opens = curOpens();
      const decl: RawDecl = {
        name, kind, visibility, noncomputable: mods.has('noncomputable'), attributes, doc, cmd, nameTok,
        sig: { from: k + 1, to: sigEnd }, prefix: `${kind} ${name}`, ns, opens, parent: null, generated: false,
        fields: [], ctors: [],
      };
      if ((kind === 'structure' || kind === 'class') && !isInductive && toks[sigEnd]?.text === 'where') {
        decl.fields = scanFields(toks, sigEnd + 1, cmd.to);
      }
      if (isInductive) decl.ctors = scanCtors(toks, sigEnd, cmd.to);
      out.decls.push(decl);
      for (const f of decl.fields) {
        out.decls.push({
          ...decl, name: `${name}.${f.name}`, kind: 'def', attributes: [], doc: null, nameTok: f.nameTok,
          cmd: { from: f.nameTok, to: f.type.to }, sig: f.type, prefix: `def ${name}.${f.name} :`, ns: name.split('.'),
          parent: name, generated: true, fields: [], ctors: [],
        });
      }
      for (const ct of decl.ctors) {
        out.decls.push({
          ...decl, name: `${name}.${ct.name}`, kind: 'ctor', attributes: [], doc: null, nameTok: ct.nameTok,
          cmd: { from: ct.nameTok, to: ct.type.to }, sig: ct.type, prefix: `ctor ${name}.${ct.name}`, ns: name.split('.'),
          parent: name, generated: false, fields: [], ctors: [],
        });
      }
    }
  }
  return out;
}

// Fields of a structure: `name+ : type` entries starting a line (or following a
// docstring), each running until the next token at or left of the field column.
function scanFields(toks: Tok[], from: number, to: number) {
  const fields: { name: string; nameTok: number; type: Range }[] = [];
  let fieldCol = -1;
  let i = from;
  // An optional `mk ::` constructor name.
  if (toks[i]?.kind === 'ident' && toks[i + 1]?.text === ':' && toks[i + 2]?.text === ':') i += 3;
  while (i < to) {
    const t = toks[i];
    const entryStart = t.kind === 'ident' && (t.lineStart || toks[i - 1]?.kind === 'doc') && (fieldCol < 0 || t.col === fieldCol);
    if (!entryStart) {
      i++;
      continue;
    }
    // Field names start after any modifiers, e.g. `protected npow : ...`.
    let first = i;
    while (MODIFIERS.has(toks[first].text) && toks[first + 1]?.line === t.line) first++;
    let j = first;
    while (j < to && toks[j].kind === 'ident' && toks[j].line === t.line) j++;
    if (toks[j]?.text !== ':' || toks[j + 1]?.text === ':') {
      i++;
      continue;
    }
    if (fieldCol < 0) fieldCol = t.col;
    let end = j + 1;
    let depth = 0;
    for (; end < to; end++) {
      const u = toks[end];
      if (u.lineStart && u.col <= fieldCol) break;
      if (u.kind === 'doc') break;
      if (u.kind === 'sym' && OPEN.has(u.text)) depth++;
      else if (u.kind === 'sym' && CLOSE.has(u.text)) depth--;
      else if (depth === 0 && u.text === ':=') break;
    }
    for (let n = first; n < j; n++) fields.push({ name: toks[n].text, nameTok: n, type: { from: j + 1, to: end } });
    i = end;
  }
  return fields;
}

// Constructors of an inductive type: `| name ...` at bracket depth 0.
function scanCtors(toks: Tok[], from: number, to: number) {
  const ctors: { name: string; nameTok: number; type: Range }[] = [];
  let depth = 0;
  let cur: { name: string; nameTok: number; from: number } | null = null;
  const finish = (end: number) => {
    if (cur) ctors.push({ name: cur.name, nameTok: cur.nameTok, type: { from: cur.from, to: end } });
    cur = null;
  };
  for (let i = from; i < to; i++) {
    const t = toks[i];
    if (t.kind === 'sym' && OPEN.has(t.text)) depth++;
    else if (t.kind === 'sym' && CLOSE.has(t.text)) depth--;
    else if (depth === 0 && t.text === '|' && toks[i + 1]?.kind === 'ident') {
      finish(i);
      cur = { name: toks[i + 1].text, nameTok: i + 1, from: i + 2 };
      i++;
    } else if (depth === 0 && t.text === 'deriving' && t.lineStart) {
      finish(i);
      return ctors;
    }
  }
  finish(to);
  return ctors;
}
