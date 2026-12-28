status: draft

# Fake data generator

A script that produces a complete, conforming D (see `data-format.md`) from real Lean source files, without elaborating them. The frontend is developed and tested against its output until the real backend exists.

## Goal

The *shape* of the output should be realistic: real module structure, real declaration names, real statements and docstrings, real source text, and dependency and reference data with the density and patterns real data has. The *meaning* of the output need not be correct: a reference may point to the wrong declaration of the same short name, and a signature is the source text of the statement rather than Lean's pretty-printed form.

Scale is not a goal. Performance at scale is covered by the SQLite experiment. A few hundred modules is enough.

## Input

A directory of Lean source files and the module name prefix it corresponds to, for example a pinned checkout of Mathlib restricted to a few subdirectories:

```
npx tsx fake/generate.ts --src ~/mathlib4 --include Mathlib/Order Mathlib/Algebra/Group Mathlib/Logic --out web/fake-d
```

The generator also accepts Lean core's `src/Init` so that common constants (`Nat`, `Eq`, `List`) have definitions in the fake data. A reference to a name that is defined in none of the input files becomes a declaration in a synthetic module `_External`, with no source, so that every id in the output resolves.

## Extraction

The generator reads each file as text and makes one pass with a small hand-written scanner. It does not try to parse Lean terms.

- **Modules and imports.** Module name from the file path; imports from the `import` lines at the top.
- **Comments and strings.** The scanner skips nested `/- -/` comments, `--` comments and string literals, so that their contents are not mistaken for declarations or identifiers. It keeps `/-- -/` docstrings and `/-! -/` module docs.
- **Namespaces.** It tracks `namespace`, `section` and `end`, and `open` lines within them.
- **Declarations.** A declaration starts at a line beginning with optional `@[...]` attributes, optional modifiers (`private`, `protected`, `noncomputable`, `partial`, `unsafe`), and one of the keywords `theorem`, `lemma`, `def`, `abbrev`, `instance`, `structure`, `class`, `inductive`, `opaque`, `axiom`. It ends where the next declaration, `end`, `namespace`, `section` or other top-level command starts.
  - Full name: the declared name, prefixed by the current namespace. Anonymous instances get a name like Lean's (`instAddNat` style) built from the tokens of the class application.
  - Signature: the source text from the keyword to the `:=`, `where` or first `|` at bracket depth zero, with whitespace normalized.
  - Docstring: the `/-- -/` comment immediately before it.
  - Attributes: the contents of `@[...]`, split on commas.
  - Kind: from the keyword (`lemma` becomes `theorem`).
  - Fields: for `structure` and `class`, the `name : type` lines after `where`; constructors for `inductive`, from the `|` lines.
  - Generated declarations: for each structure, `.mk` and one projection per field; for each inductive, `.rec`. These are marked `is_generated`.
- **Identifier occurrences.** Every identifier token in a declaration (outside comments and strings) is resolved against the set of known full names, trying the current namespace, its parents, opened namespaces and the root, in Lean's order. Unresolved tokens are dropped. Each resolved occurrence becomes a `source_ref` row, and the occurrence of a declaration's own name is its defining occurrence.

## Faked semantics

- **Dependencies.** An occurrence inside the signature is a `type` edge; an occurrence in the body only is a `value` edge.
- **Rich text.** The signature's text, prefixed by kind and name. Each resolved identifier in it becomes a `const` span. Each binder name in a `(x : T)`, `{x : T}` or `[x : T]` group, and each later occurrence of the same name in the signature, becomes a `bvar` span. One `term` hover per parenthesized group, giving the group's own text, so the hover code path is exercised.
- **Instances.** For each `instance`, the first resolved identifier after the colon in its signature is taken as the class.
- **Doc links.** Backtick-quoted spans in docstrings that resolve as identifiers.

## Output

The generator writes D through the same code path the real backend's output will go through on the frontend side: it creates each database with the schema DDL from `data-format.md`, inserts rows, builds the FTS indexes, and runs `ANALYZE` and `VACUUM`. It then chunks the global database with the chunking code in `frontend/src/data/`, next to the chunk backend that reads chunks.

The schema DDL is kept in one file, `frontend/src/format/schema.sql`, which the generator uses to create databases and `checkFormat` uses to check them. After writing D, the generator calls `checkFormat` on it and fails if it reports a problem.

## Edge cases to include

Realistic source already contains most of these. The generator checks that the output includes at least one of each, and reports any that are missing so the input can be widened:

- names with `«»` escaping, and non-ASCII names (`ℕ`, subscripts);
- declarations with no docstring, and docstrings with math, code blocks and links;
- very long signatures that span many lines;
- `private` and `protected` declarations;
- structures that extend other structures;
- a module with no declarations, and one with more than a thousand.

The generator fails if the imports it found contain a cycle, since that means the scanner misread an `import` line.

## Determinism

The output depends only on the input files and the generator's version. Two runs on the same input produce byte-identical files, apart from the `build_id`, which the generator takes as an argument.

## Work items

1. `schema.sql` and `checkFormat`.
2. Scanner: comments, strings, namespaces, declaration boundaries. Tested on a handful of hand-picked files.
3. Name resolution and identifier occurrences.
4. Writing module databases.
5. Writing the global database, including FTS indexes and chunking.
6. Edge case report.
7. Run on the chosen input and commit the generator's command line (not its output) to the repository; the GitHub Actions workflow regenerates D on each deploy.

## Open question

Which Lean sources to use as input. A pinned Mathlib commit restricted to a few related directories (orders, groups, logic) gives realistic docstrings and cross-module references. The generator needs a checkout to be available locally and in the GitHub Actions workflow.
