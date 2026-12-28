status: draft

# Data format: the frontend/backend contract

This document describes D, the set of static files the backend produces from a Lean development L and the frontend reads. It is the agreement between the two halves of the system. The backend may compute D however it likes, and the frontend may query D however it likes, as long as both sides conform to this document.

The schemas, file layout and indexes described here are also a public interface. Tools and agents other than our frontend may open these databases and run their own SQL against them. Every index listed here is therefore a commitment: removing one is a breaking change, and so is changing what a column means. Breaking changes are allowed, and are signalled by the format version (see "Versioning").

## Principles

- D is a static file tree. It is served by a plain static host with no server-side logic.
- There are two kinds of database:
  - one **module database** per Lean module, small enough to download whole and query in memory;
  - one **global database**, split into fixed-size chunk files and read a page at a time through the read-only VFS validated in `sqlite-experiment.md`.
- A client attaches the global database once and attaches module databases as the user visits modules, all on one SQLite connection, so that SQL can join across them.
- Everything needed to render one module (its source, its declarations, their signatures and docstrings) is in that module's database. Rendering a module page needs no reads from the global database.
- Everything needed to answer a question about the whole development (search, references, imports) is in the global database. Answering such a question needs no module databases.
- Module databases are produced independently, one per module, so the backend can produce them in parallel. The global database is assembled from information about all modules.

## Identifiers

Declarations and modules are identified by their full Lean names, for example `Nat.add_comm` and `Mathlib.Algebra.Group.Basic`. Names are what appear in URLs and in links from external documents.

Inside the databases, rows refer to declarations and modules by integer ids:

- A declaration's id is derived from its full name: the first 53 bits of the SHA-256 hash of the name's UTF-8 encoding, read as a big-endian unsigned integer.
- A module's id is derived the same way from the module's name.

Integer ids keep the edge tables (`dep`, `source_ref`, `instance`) and their indexes, which make up most of the global database, several times smaller than they would be with full names, so queries over them touch fewer chunks.

Ids fit in a JavaScript number without loss. Because an id depends only on the name, a module database can be produced without knowing anything about other modules, and an unchanged module produces an identical file across builds. The backend checks for collisions when it builds the global database and fails the build if two names share an id.

The name printed for a declaration uses Lean's escaping (`«...»`) where needed, so that a printed name parses back to the same name. That printed form is the string that is hashed.

## File layout

```
<root>/
  global/000000.bin
  global/000001.bin
  ...
  modules/Mathlib/Algebra/Group/Basic.sqlite
  ...
```

- The global database is split into chunk files of exactly 64 KiB, named by chunk number as `build-fixture.mjs` names them; the last chunk holds whatever remains and may be shorter. The chunk size is part of this format, so a client needs no other information to read it. The database's total size comes from its own header in chunk 0 (page size at offset 16, page count at offset 28), which the client reads first in any case.
- Each module database is a single SQLite file at a path derived from the module's name: its name components joined by `/`, with `.sqlite` appended. A client that knows a module's name can fetch its database directly.

Information about the build as a whole is in the global database's `build` table.

## Databases

All databases:

- are written in rollback-journal mode, vacuumed, and analyzed (`ANALYZE`) before publishing;
- record the format version in `PRAGMA user_version`;
- use `TEXT` for names and source, `INTEGER` for ids and positions;
- give source positions as 1-based line numbers and 0-based columns counted in UTF-16 code units, as in the Language Server Protocol, so that JavaScript can use them directly.

Kinds of declaration are stored as text, from this list: `theorem`, `def`, `abbrev`, `opaque`, `axiom`, `instance`, `structure`, `class`, `inductive`, `ctor`, `recursor`, `quotient`. A structure field projection is a `def` with a row in `field`.

### Rich text: signatures and other pretty-printed terms

Pretty-printed terms (signatures, field types, constructor types) are stored as JSON with this shape:

```json
{ "text": "theorem Nat.add_comm (n m : ℕ) : n + m = m + n",
  "spans": [[25, 26, "const", 1234567890123], [32, 33, "bvar", 0], ...] }
```

- `text` is the pretty-printed string, broken into lines where Lean's formatter breaks it at the backend's chosen width.
- `spans` is a list of `[start, end, kind, data]`, with `start` and `end` as UTF-16 offsets into `text`, sorted by `start`. Spans may nest but do not otherwise overlap.
- `kind` is one of:
  - `const`: an occurrence of a constant; `data` is its declaration id.
  - `bvar`: a bound variable or binder; `data` is an index distinguishing binders within this term, so the frontend can highlight all uses of one binder.
  - `sort`: a universe sort; `data` is null.
  - `term`: any other subterm with a type worth showing on hover; `data` is an index into a separate `hovers` array in the same JSON object, whose entries are rich text of the same shape without further hovers.

This gives at least what doc-gen4 shows: every constant in a statement is a link. The `term` hovers go further, showing the type of a subterm, and the backend may leave them out at first.

### Module database

One per module. Its tables refer to declarations by id. For every declaration in another module that this module's rich text or source references, the module database also contains a row in `extern_decl`, so the frontend can label and link it without consulting the global database.

```sql
CREATE TABLE module_info (
  name TEXT NOT NULL,               -- e.g. Mathlib.Algebra.Group.Basic
  path TEXT NOT NULL,               -- source path relative to the project root
  module_doc TEXT                   -- concatenated /-! -/ comments, Markdown
);

CREATE TABLE source_line (
  line INTEGER PRIMARY KEY,         -- 1-based
  text TEXT NOT NULL                -- without the trailing newline
);

-- Every identifier occurrence in the source that resolves to a constant,
-- from the module's .ilean file (both definitions and uses).
CREATE TABLE source_ref (
  line INTEGER NOT NULL,
  col_start INTEGER NOT NULL,
  col_end INTEGER NOT NULL,
  decl_id INTEGER NOT NULL,
  is_def INTEGER NOT NULL,          -- 1 at the defining occurrence
  PRIMARY KEY (line, col_start)
) WITHOUT ROWID;
CREATE INDEX source_ref_decl ON source_ref(decl_id);

CREATE TABLE decl (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  visibility TEXT NOT NULL,         -- public | protected | private
  noncomputable INTEGER NOT NULL,
  -- Range of the whole command in source_line, and of the name at its definition.
  start_line INTEGER NOT NULL, start_col INTEGER NOT NULL,
  end_line INTEGER NOT NULL, end_col INTEGER NOT NULL,
  name_line INTEGER, name_col INTEGER,
  signature TEXT NOT NULL,          -- rich text JSON
  docstring TEXT,                   -- Markdown, as written
  attributes TEXT NOT NULL,         -- JSON array of strings, e.g. ["simp", "ext"]
  parent_id INTEGER,                -- the structure of a projection, inductive of a ctor, etc.
  is_generated INTEGER NOT NULL     -- 1 for auxiliary declarations (rec, mk, proj, eq lemmas)
);
CREATE INDEX decl_start ON decl(start_line);

-- Fields of structures and classes, in declaration order, including inherited ones.
CREATE TABLE field (
  structure_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  projection_id INTEGER NOT NULL,
  type TEXT NOT NULL,               -- rich text JSON
  inherited_from INTEGER,           -- id of the parent structure, if inherited
  PRIMARY KEY (structure_id, position)
) WITHOUT ROWID;

-- Constructors of inductive types, in order.
CREATE TABLE ctor (
  inductive_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  ctor_id INTEGER NOT NULL,
  PRIMARY KEY (inductive_id, position)
) WITHOUT ROWID;

-- Names and modules of declarations defined elsewhere but referenced here.
CREATE TABLE extern_decl (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  module TEXT NOT NULL
);
```

Docstrings are stored as written. Code spans in backticks that name a declaration (as doc-gen4 resolves them) are listed in:

```sql
CREATE TABLE doc_link (
  decl_id INTEGER NOT NULL,         -- declaration whose docstring this is (0 for module_doc)
  start_offset INTEGER NOT NULL,    -- UTF-16 offsets into the docstring
  end_offset INTEGER NOT NULL,
  target_id INTEGER NOT NULL,
  PRIMARY KEY (decl_id, start_offset)
) WITHOUT ROWID;
```

### Global database

```sql
CREATE TABLE module (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  path TEXT NOT NULL,
  n_lines INTEGER NOT NULL,
  n_decls INTEGER NOT NULL
);

CREATE TABLE import (
  module_id INTEGER NOT NULL,
  imported_id INTEGER NOT NULL,
  PRIMARY KEY (module_id, imported_id)
) WITHOUT ROWID;
CREATE INDEX import_rev ON import(imported_id, module_id);

-- One row per declaration in the development, with enough to list it in search
-- results without opening its module database.
CREATE TABLE decl (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  module_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  visibility TEXT NOT NULL,
  is_generated INTEGER NOT NULL,
  start_line INTEGER NOT NULL,
  signature_text TEXT NOT NULL,     -- plain text of the signature, no spans
  doc_summary TEXT                  -- first paragraph of the docstring, Markdown
);
CREATE INDEX decl_module ON decl(module_id, start_line);

-- Dependency edges: src uses dst.
-- part = 'type' when dst occurs in src's type,
--        'value' when dst occurs only in src's value (body or proof).
CREATE TABLE dep (
  src_id INTEGER NOT NULL,
  dst_id INTEGER NOT NULL,
  part TEXT NOT NULL,
  PRIMARY KEY (src_id, dst_id)
) WITHOUT ROWID;
CREATE INDEX dep_rev ON dep(dst_id, part, src_id);

-- Instances, by the class they are instances of.
CREATE TABLE instance (
  class_id INTEGER NOT NULL,
  instance_id INTEGER NOT NULL,
  PRIMARY KEY (class_id, instance_id)
) WITHOUT ROWID;
CREATE INDEX instance_rev ON instance(instance_id);

-- Exactly one row describing this build.
CREATE TABLE build (
  build_id TEXT NOT NULL,           -- unique per run of the backend
  project_name TEXT NOT NULL,       -- e.g. mathlib
  project_rev TEXT NOT NULL,        -- git commit of L
  toolchain TEXT NOT NULL,          -- e.g. leanprover/lean4:v4.x.y
  source_url_template TEXT          -- e.g. https://github.com/leanprover-community/mathlib4/blob/<rev>/{path}#L{line}
);
```

**Search indexes** (all FTS5, which is in the stock build):

```sql
-- Identifier search. Names are split into tokens on '.', '_' and lowerCamelCase
-- boundaries by the backend; `tokens` holds the result separated by spaces.
-- `name_tri` supports substring match and candidate generation for typo repair.
CREATE VIRTUAL TABLE name_fts USING fts5(tokens, content='', prefix='2 3');
CREATE VIRTUAL TABLE name_tri USING fts5(name, content='decl', content_rowid='id', tokenize='trigram');

-- Docstring search, with stemming. Stopwords are dropped by the client when it
-- builds the query. Rowid is the declaration id.
CREATE VIRTUAL TABLE doc_fts USING fts5(doc, content='', tokenize='porter unicode61', prefix='2 3');

-- Raw source search: substring match over source lines of every module.
-- Rowid is module_line.id.
CREATE TABLE module_line (
  id INTEGER PRIMARY KEY,
  module_id INTEGER NOT NULL,
  line INTEGER NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX module_line_pos ON module_line(module_id, line);
CREATE VIRTUAL TABLE source_tri USING fts5(text, content='module_line', content_rowid='id', tokenize='trigram');
```

Notes on the search indexes:

- `name_fts` and `doc_fts` are contentless (`content=''`): they return rowids, which are declaration ids, and the client joins to `decl` for display.
- Typo repair for names: the client fetches candidates from `name_tri` by trigrams of the query and ranks them by edit distance itself. (The stock build has no `spellfix1`.)

## Versioning

- `PRAGMA user_version` in every database carries the format version, an integer. It is stored in the SQLite file header (offset 60), so a client reading the global database gets it in chunk 0 with no further fetches, and can check it before relying on any table.
- The frontend refuses to open a D whose format version it does not know, and says so.
- Any change that can break an existing query (a removed or renamed table, column or index, or a changed meaning) increments the version. Adding a table, column or index does not.

## Conformance

A function in the frontend code, `checkFormat`, validates a D against this document: the file layout, each database's schema and `user_version`, that every id referenced exists, that ids match the hash of their names, and that the FTS tables agree with the tables they index. It runs under Node on a local directory tree, reading D through the same data layer as every other query. The fake data generator calls it on its output, and the query module tests call it before anything else.

## Out of scope

- Type-based search, in the style of loogle.
- Dependency closure of statements. This is expected to need data precomputed by the backend, beyond the `dep` table, in a later version of the format.
