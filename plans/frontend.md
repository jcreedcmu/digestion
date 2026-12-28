status: draft

# Frontend design

The frontend is a single-page web application, written in TypeScript with React, that reads D (described in `data-format.md`) from a static host and lets a reader browse and search a Lean development, with the emphasis on reading and reviewing theorem statements and definitions. It does not show proofs or proof states.

The frontend is built and tested against fake data (`fake-data.md`) and does not depend on the real backend until the two are integrated.

## Architecture

```
 main thread                         Web Worker
┌──────────────────────┐  messages  ┌──────────────────────────────────┐
│ React UI             │ ─────────▶ │ query module                     │
│  routes, views,      │ ◀───────── │  named queries over SQL          │
│  rich text renderer  │            │ data layer                       │
└──────────────────────┘            │  one SQLite connection           │
                                    │  global db: chunk VFS (attached) │
                                    │  module dbs: deserialized, LRU   │
                                    └──────────────────────────────────┘
```

Three layers, each usable without the ones above it:

1. **Data layer** (worker): opens D, manages the SQLite connection and the attached databases.
2. **Query module** (worker): a set of named, typed queries implementing every feature. It is the only code that writes SQL.
3. **UI** (main thread): React components that call the query module through a typed message channel and render the results.

The query module and data layer also run under Node, against a local copy of D, so that the same queries are available to command-line tools and agents (see "Programmatic access").

## Data layer

**Startup**

- Start SQLite WASM in the worker, install the chunk VFS (`web/vfs.js`, `web/chunks.js` from the experiment, ported to TypeScript), and `ATTACH` the global database as schema `global`. The VFS learns the database's size from the SQLite header in chunk 0, which the open reads first anyway.
- Check `PRAGMA global.user_version` and show a clear error for an unknown format version. Read the `build` table.
- Set a generous page cache for the global database (`PRAGMA global.cache_size`), since one connection lives for the whole session and SQLite's page cache is what makes repeated queries free (FACTS `sqlite-page-cache-vs-browser-cache`).
- If the page was opened at a module route, fetch that module's database at the same time as chunk 0, since its path follows from the module name.

**Module databases**

- Downloaded whole with `fetch` from the path given by the module's name, then attached read-only in memory with `sqlite3_deserialize`, as the experiment's `.deserialize` command does, under a schema name derived from the module (for example `m_<id>`).
- SQLite allows at most 10 attached databases in the stock build. The data layer keeps the most recently used module databases attached (up to 8, leaving room for the global one) and detaches the least recently used when it needs room.

## Query module

Each feature in `digestion-tool.md` is one or more named queries, except type-based search and dependency closure, which are outside the scope of this plan. Each query has typed inputs and outputs and a short documentation comment, and runs entirely inside the worker. The UI never sees SQL; tools and agents may use either these queries or SQL of their own against the documented schema.

| Query | Feature | Reads |
|---|---|---|
| `moduleList()` | Browsing | `global.module` |
| `moduleSource(module)` | Source view | module db `source_line`, `source_ref` |
| `moduleDecls(module)` | Module view | module db `decl`, `field`, `ctor`, `extern_decl`, `doc_link` |
| `declByName(name)` | Jump to a declaration | `global.decl`, then its module db |
| `declAt(module, line, col)` | Source to presentation | module db `decl` by range |
| `refsAt(module, line, col)` | Jump-to-def from source | module db `source_ref` |
| `findReferences(decl, {part})` | Find references | `global.dep` via `dep_rev` |
| `dependencies(decl, {part})` | Direct dependencies | `global.dep` |
| `imports(module)`, `importedBy(module)` | Module structure | `global.import` |
| `instancesOf(class)`, `classesOf(instance)` | Instances, as doc-gen4 lists them | `global.instance` |
| `searchNames(q)` | Identifier search, with typo repair | `name_fts`, `name_tri` |
| `searchDocs(q)` | Docstring search | `doc_fts` |
| `searchSource(q)` | Raw source search | `source_tri`, `module_line` |

Search behaviour, matching what Verso's search does today (Porter stemming, stopword removal, prefix expansion):

- Stemming comes from the `porter` tokenizer on `doc_fts`.
- Stopwords are removed from the query by the query module before it builds the `MATCH` expression.
- Prefix expansion uses FTS5 prefix queries (`term*`), sped up by the `prefix` option on the tables.
- Typo repair: if `searchNames` finds few exact or prefix hits, it fetches candidates sharing trigrams with the query from `name_tri` and ranks them by edit distance.

Every query returns plain JSON-serializable data. Results that are lists take a `limit` and return whether more were available, so no query can accidentally read a large part of the global database.

## UI

**Routes**

Routes use the URL fragment, since a static host cannot serve the application for arbitrary paths. These URLs are a public interface: Verso documents and other external sites link into them.

| Route | View |
|---|---|
| `#/` | Project overview: module tree, search box |
| `#/mod/<Module.Name>` | Module view |
| `#/mod/<Module.Name>?L<line>` | Module view scrolled to a source line |
| `#/decl/<Decl.Name>` | Declaration view (shows the declaration within its module view) |
| `#/search?q=<text>&in=names,docs,source` | Search results |
| `#/refs/<Decl.Name>` | References to a declaration |

**Module view**

- Two panes, side by side: the presentation (declarations with signatures and docstrings, as doc-gen4 shows them) and the source.
- Selecting a declaration in either pane scrolls the other to it and highlights it. This is "bidirectional navigation between source code and presentation".
- In the source pane, identifiers with a `source_ref` are links (jump to definition) and show the target's signature on hover.
- Generated declarations (`is_generated`) are hidden by default.

**Declaration display**, for parity with doc-gen4:

- Kind, name, and signature as rich text: every constant is a link with its signature on hover; binder occurrences highlight together; `term` spans show their type on hover when the data includes it.
- Docstring rendered as Markdown, with `doc_link` spans as links and `$...$` math rendered with KaTeX.
- Attributes.
- Structures and classes: fields with their types, marking inherited ones. Inductives: constructors with their types.
- Classes: their instances. Instances: their classes.
- A link to the source on the project's host, from `sourceUrlTemplate`.
- A link to its references.

**Rich text renderer**

One React component renders the rich text JSON format from `data-format.md`. All signatures, field types and hovers use it. It needs the names of referenced declarations for link targets and hovers; within a module view these come from the module database's `decl` and `extern_decl` tables, so rendering a module needs no global reads.

**Search view**

One search box, with results grouped by kind (names, docstrings, source) and a filter for which kinds to search.

## Programmatic access

- The query module is published as a package usable from Node, operating on a local directory holding D. Under Node, the chunk backend reads chunk files from disk synchronously, as stage 1 of the experiment did, and module databases are read from disk.
- A small command-line tool, `digestion-query`, exposes each named query, and `checkFormat`, as a subcommand with JSON output, for example `digestion-query decl-at Mathlib/Order/Basic.lean 120 4`. Each subcommand only parses arguments and calls the function. This is how editors, agents and the Lean workbench reach the same information as the web UI, including the source position of any declaration shown in the presentation.
- The schemas themselves are documented in `data-format.md` for anyone who wants SQL the query module does not provide.

## Repository layout

```
frontend/
  src/data/      data layer (VFS, chunk backend, module db manager)
  src/query/     query module
  src/format/    schema.sql and checkFormat
  src/worker.ts  worker entry point and message handling
  src/ui/        React application
  cli/           digestion-query
  test/          query module tests, run under Node against fake D
```

Build with Vite. The SQLite WASM files are copied into the build output as in the experiment's `copy-engine` script.

## Testing

- **Query module tests** run under Node against a fake D, checking each named query's results for a set of known declarations in the fake data. They are the main correctness tests, and they also run against real backend output once it exists.
- **UI** is developed against fake D served by any plain static file server, for example `python3 -m http.server --directory <build output>`.
- **Read counts.** Each query test records the number of global database page reads, and the test fails if a query exceeds a budget set for it. This catches a query that silently stops using an index.

## Work items, in order

1. Port the experiment's VFS, chunk backend and worker to TypeScript; set up Vite, React and the worker message channel.
2. Data layer: global attach, module database manager with LRU.
3. Fake D available (from `fake-data.md`).
4. Query module for module and declaration display: `moduleList`, `moduleSource`, `moduleDecls`, `declByName`, `declAt`, `refsAt`.
5. Rich text renderer and Markdown docstring rendering.
6. Module view with both panes and bidirectional navigation. Declaration route.
7. References and dependencies: `findReferences`, `dependencies`, the refs view.
8. Search: names (with typo repair), docstrings, source; the search view.
9. `digestion-query` command-line tool.
10. Deploy fake D and the frontend to GitHub Pages and measure chunk fetches, load times, and the download size of the largest module databases.

## Open questions

- How should very large search result sets (a common word in docstrings, a short source substring) be ranked, given that FTS5's `bm25` ranking reads the whole row list of each term?
- What should the project overview show beyond the module tree? For example, every use of `axiom` and `sorry`.
