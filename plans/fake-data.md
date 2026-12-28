status: implemented

# Fake data generator

A script that produces a complete, conforming D (see `data-format.md`) from real Lean source files, without elaborating them. The frontend is developed and tested against its output until the real backend exists.

## Goal

The *shape* of the output should be realistic: real module structure, real declaration names, real statements and docstrings, real source text, and dependency and reference data with the density and patterns real data has. The *meaning* of the output need not be correct: a reference may point to the wrong declaration of the same short name, and a signature is the source text of the statement rather than Lean's pretty-printed form.

Scale is not a goal. Performance at scale is covered by the SQLite experiment. A few hundred modules is enough.

The generator only needs to handle the common case well. Declarations it cannot make sense of are skipped.

## Input

A directory of Lean source files, for example a checkout of Mathlib restricted to a few subdirectories:

```
node fake/generate.ts --src ~/mathlib4 --include Mathlib/Order Mathlib/Algebra/Group Mathlib/Logic --out web/fake-d
```

## Extraction

The generator reads each file as text and makes one pass with a small hand-written scanner. It does not try to parse Lean terms.

- **Modules and imports.** Module name from the file path; imports from the `import` lines at the top.
- **Comments and strings.** The scanner skips nested `/- -/` comments, `--` comments and string literals, so that their contents are not mistaken for declarations or identifiers. It keeps `/-- -/` docstrings and `/-! -/` module docs.
- **Namespaces.** It tracks `namespace`, `section` and `end`, and `open` lines within them.
- **Declarations.** A declaration starts at a line beginning with optional `@[...]` attributes, optional modifiers (`private`, `protected`, `noncomputable`), and one of the keywords `theorem`, `lemma`, `def`, `abbrev`, `instance`, `structure`, `class`, `inductive`. It ends where the next declaration, `end`, `namespace`, `section` or other top-level command starts.
  - Full name: the declared name, prefixed by the current namespace. Anonymous instances are skipped.
  - Signature: the source text from the keyword to the `:=`, `where` or first `|` at bracket depth zero, with whitespace normalized.
  - Docstring: the `/-- -/` comment immediately before it.
  - Attributes: the contents of `@[...]`, split on commas.
  - Kind: from the keyword (`lemma` becomes `theorem`).
  - Fields: for `structure` and `class`, the `name : type` lines after `where`, each with a projection declaration `S.name` marked `is_generated`. Constructors: for `inductive`, the `|` lines, each a declaration of kind `ctor`.
- **Identifier occurrences.** Every identifier token in a declaration (outside comments and strings) is resolved against the set of known full names, trying the current namespace, its parents, opened namespaces and the root, in Lean's order. Unresolved tokens are dropped. Each resolved occurrence becomes a `source_ref` row, and the occurrence of a declaration's own name is its defining occurrence.

## Faked semantics

- **Dependencies.** An occurrence inside the signature is a `type` edge; an occurrence in the body only is a `value` edge.
- **Rich text.** The signature's text, prefixed by kind and name. Each resolved identifier in it becomes a `const` span. Each binder name in a `(x : T)`, `{x : T}` or `[x : T]` group, and each later occurrence of the same name in the signature, becomes a `bvar` span.
- **Instances.** For each `instance`, the first resolved identifier after the colon in its signature is taken as the class.
- **Doc links.** Backtick-quoted spans in docstrings that resolve as identifiers.

## Output

The generator creates each database with the schema DDL from `data-format.md`, inserts rows, builds the FTS indexes, and runs `ANALYZE` and `VACUUM`. It then chunks the global database with the chunking code in `frontend/src/data/`, next to the chunk backend that reads chunks.

The schema DDL is kept in one file, `frontend/src/format/schema.sql`, which the generator uses to create databases and `checkFormat` uses to check them. After writing D, the generator calls `checkFormat` on it and fails if it reports a problem.

## Work items

1. `schema.sql` and `checkFormat`.
2. Scanner: comments, strings, namespaces, declaration boundaries. Tested on a handful of hand-picked files.
3. Name resolution and identifier occurrences.
4. Writing module databases.
5. Writing the global database, including FTS indexes and chunking.
6. Run on a few Mathlib directories and check the result by eye in the frontend.

## Open question

Which Lean sources to use as input. A few related Mathlib directories (orders, groups, logic) give realistic docstrings and cross-module references.
