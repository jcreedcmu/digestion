status: implemented

# Experiment: stock SQLite WASM with a minimal custom VFS

## Question

Can the unmodified official SQLite WASM package open and query a database whose bytes arrive only through a virtual filesystem (VFS) that we wrote ourselves, with no changes to SQLite and no special server headers?

The intended use is a database too large to download, queried with targeted lookups that each touch a small part of it. The browser stages therefore never read the whole database: every query is a targeted one, and nothing downloads the database in full.

The database is hosted as a set of fixed-size chunk files, each fetched whole with a plain `GET`. Whole-file responses are cacheable by browsers and CDNs in the ordinary way.

This is a feasibility check on synthetic data. It does not try to show that the approach is fast enough, or that it suits any particular application; those questions only matter if this experiment passes.

## Hypotheses

1. The official package (`@sqlite.org/sqlite-wasm`) lets us register a VFS written entirely in JavaScript.
2. A read-only VFS that is sufficient for querying fits in under 300 lines of JavaScript.
3. SQLite's synchronous I/O calls can be satisfied in a browser by blocking HTTP requests for whole chunk files, made from a Web Worker, against a plain static file server.
4. GitHub Pages serves the chunk files correctly, so the same code works there unchanged.

## Structure

The VFS is kept separate from the source of the bytes. The VFS is given a *backend* with two synchronous functions:

| Function | Returns |
|---|---|
| `size()` | Total size of the database in bytes |
| `read(offset, length)` | Up to `length` bytes starting at `offset` |

The VFS itself contains no networking code. The chunk backend maps each read onto the chunks it covers and fetches each of those chunks through a synchronous chunk fetcher. This split lets the experiment run in three stages, each isolating a different risk.

| Stage | Environment | Chunk fetcher | Risk it isolates |
|---|---|---|---|
| 1 | Node, no network | Synchronous read of a local chunk file | Can we register a JavaScript VFS on the stock build, and are our VFS and chunk backend correct? |
| 2 | Browser Web Worker, local static server | Blocking `XMLHttpRequest` for the chunk file | Does the synchronous bridge work in real browsers against a plain static server? |
| 3 | Browser Web Worker, GitHub Pages | The stage 2 fetcher, unchanged | Does a real static host serve the chunk files we need? |

Reading the outcome:

- Stage 1 fails: the problem is the VFS registration API, our VFS code or the chunk mapping.
- Stage 1 passes and stage 2 fails: the problem is the browser bridge, not SQLite or the VFS.
- Stages 1 and 2 pass and stage 3 fails: the problem is how the host serves the chunk files, not our code.

Stage 3 uses the same page, worker, VFS and backend as stage 2. Only the host changes.

## Fixture

A synthetic database, built with the same stock SQLite WASM build that will later read it.

**Schema**

- Table `a`: an integer primary key, a text column with a secondary index, a numeric column with no index, and a longer text column.
- Table `b`: a composite primary key whose first column refers to rows of `a`, giving several `b` rows per `a` row.
- One FTS5 full-text index over the longer text column of `a`, with the default tokenizer.

**Requirements**

- Enough rows that the table and index B-trees are at least three levels deep at the smallest page size. A few hundred thousand rows in `a` is sufficient.
- Generated from a fixed random seed, so that runs are repeatable.
- Written in rollback-journal mode, not WAL, and vacuumed before use.
- Produced at two page sizes (for example 4 KB and 64 KB), to cover both deep and shallow trees.
- All fixtures together under GitHub Pages' 1 GB limit for a published site.

**Chunking**

- Each database is split into chunk files of one fixed size, 64 KB initially. The size is set in one place, `build-fixture.mjs`, and the browser learns it from the manifest.
- A manifest per database gives its total size, the chunk size and the chunk count.
- The last chunk holds whatever remains and may be shorter.
- A read may cover part of one chunk or span several; the chunk size need not match the page size.

## VFS under test

**Behaviour**

- Opens only the main database file. Requests to open journal, WAL or temporary files are refused.
- Reports that no journal or WAL file exists.
- Serves reads from the backend. A read past the end of the file is zero-filled and reported as a short read.
- Refuses every write, truncate and delete.
- Treats locking and sync calls as no-ops.
- Declares the file immutable.
- Converts an exception thrown by the backend into an SQLite I/O error.

**Usage**

- The database is opened read-only with the `immutable=1` URI parameter and the name of our VFS.

**Excluded for this experiment**

- Caching and read-ahead in our own code. The chunk backend fetches every chunk a read covers, every time, so repeated fetches of a chunk show whether the browser's HTTP cache serves them.

## Query set

A fixed set of queries covering the common access paths. It is used for both the correctness check and the read counts.

| # | Query | Access path exercised |
|---|---|---|
| 1 | Count the entries in the schema table | Open and schema load only |
| 2 | Fetch one row of `a` by primary key | Point lookup in a table B-tree |
| 3 | Fetch a short range of `a` by primary key | Range scan across adjacent leaf pages |
| 4 | Fetch rows of `a` by the indexed text column | Secondary index lookup followed by table lookup |
| 5 | Join one row of `a` to its rows in `b` | Index-driven join across two B-trees |
| 6 | Aggregate `b` grouped by its first key column, over a key range | Ordered scan of an index range |
| 7 | Full-text match on a single term | FTS5 shadow tables and blob reads |
| 8 | Sort about a hundred rows of `a` by the unindexed column | Sorting without an index, which needs temporary storage |

Query 8 is included because the VFS refuses temporary files. It confirms that SQLite keeps temporary storage in memory in this build, or shows that a setting such as `PRAGMA temp_store = memory` is needed.

## Checks

| Checks | Stages |
|---|---|
| 1, 2, 4, 5 | All three |
| 3 | Stage 1 only, because it reads every page |
| 6 and 7 | Stages 2 and 3 |
| 8 | Stage 3 only |

| # | Check | Passes when |
|---|---|---|
| 1 | Register the VFS and open the database | Our VFS appears in SQLite's list of VFSes, and a read-only immutable open succeeds |
| 2 | Return the same results as a standard open | In stage 1, every query in the set returns identical rows through our VFS and through the original, unchunked database file loaded into memory the standard way. Stage 1 saves those rows, and stages 2 and 3 compare against the saved rows |
| 3 | Pass a whole-file integrity check | `PRAGMA integrity_check` returns `ok` through our VFS |
| 4 | Refuse writes cleanly | An attempted `CREATE TABLE` fails with a read-only error |
| 5 | Handle backend failure gracefully | A read that throws surfaces as an SQLite I/O error, and the same connection answers a query correctly once the backend works again |
| 6 | Work without special server headers | The page reports that it is not cross-origin isolated, and a main-thread timer keeps firing while the worker is blocked in a series of point lookups |
| 7 | Work in all three major browsers | Every other check that applies to the stage passes in current Chrome, Firefox and Safari |
| 8 | Read chunk files from GitHub Pages | Every chunk request gets a `200` response whose body has the chunk's expected length |

**Stage 2 server**

- A bare static file server that sends no COOP/COEP headers and no compression.
- It sends `Cache-Control: max-age=600`, `ETag` and `Last-Modified`, matching what GitHub Pages sends, so that browser caching behaves comparably.

**Stage 3 deployment**

- A public repository published with GitHub Pages through a GitHub Actions workflow, which builds the fixtures and chunk files, runs stage 1, and publishes the test page, the worker, the VFS, the SQLite WASM package files and the chunk files.
- No custom response headers; GitHub Pages does not allow setting them.
- The page and the chunk files are served from the same origin, so CORS is not involved.

## Recorded but not judged

These are noted as inputs to any later performance work. They do not affect pass or fail.

- Lines of code in the VFS, excluding comments and blank lines.
- Backend reads and chunk fetches per query on a fresh connection, for each page size.
- For each test in the browser: chunk fetches, how many were served by the browser's HTTP cache, and, for the rest, CDN hits and misses as reported by `X-Cache`.
- Distinct chunks fetched in a whole browser run, as a fraction of the database size.
- Download size of the SQLite WASM engine.
- Time from worker start to engine ready.
- From stage 3: the HTTP version, the `Cache-Control`, `ETag`, `Last-Modified` and `Content-Encoding` headers on chunk responses, and the typical time per chunk request.

## Pass condition

All eight checks pass, with a VFS of fewer than 300 lines.

## Out of scope

- Any application-specific schema, data or queries.
- Latency targets and simulated network conditions.
- Caching and read-ahead in our own code, and the choice of chunk size.
- Worker pools and concurrent queries.
- Hosting providers other than GitHub Pages.
- Cross-origin hosting of the database.
- Version skew between deploys.
- wa-sqlite and asynchronous VFS builds.

## Outcomes and next steps

| Outcome | Next step |
|---|---|
| Pass | Proceed to performance validation with application-shaped data: caching, chunk size, page size, worker pool, real hosts |
| Stage 1 fails | Evaluate wa-sqlite, whose main purpose is JavaScript VFSes |
| Stage 3 fails | Depending on the cause: change how chunk files are named or typed, or test another host |
| Stage 2 fails in one browser | Evaluate the alternatives for that browser: a SharedArrayBuffer bridge (needs COOP/COEP headers) or an asynchronous wa-sqlite build |
| VFS exceeds 300 lines | Review which methods forced the growth before deciding whether the limit or the approach is wrong |
