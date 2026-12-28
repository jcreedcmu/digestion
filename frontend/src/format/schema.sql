-- The schemas of D, as specified in plans/data-format.md. The two sections are
-- separated by the marker lines below; schema.ts splits them.

-- section: module

CREATE TABLE module_info (
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  module_doc TEXT
);

CREATE TABLE source_line (
  line INTEGER PRIMARY KEY,
  text TEXT NOT NULL
);

CREATE TABLE source_ref (
  line INTEGER NOT NULL,
  col_start INTEGER NOT NULL,
  col_end INTEGER NOT NULL,
  decl_id INTEGER NOT NULL,
  is_def INTEGER NOT NULL,
  PRIMARY KEY (line, col_start)
) WITHOUT ROWID;
CREATE INDEX source_ref_decl ON source_ref(decl_id);

CREATE TABLE decl (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  visibility TEXT NOT NULL,
  noncomputable INTEGER NOT NULL,
  start_line INTEGER NOT NULL, start_col INTEGER NOT NULL,
  end_line INTEGER NOT NULL, end_col INTEGER NOT NULL,
  name_line INTEGER, name_col INTEGER,
  signature TEXT NOT NULL,
  docstring TEXT,
  attributes TEXT NOT NULL,
  parent_id INTEGER,
  is_generated INTEGER NOT NULL
);
CREATE INDEX decl_start ON decl(start_line);

CREATE TABLE field (
  structure_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  projection_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  inherited_from INTEGER,
  PRIMARY KEY (structure_id, position)
) WITHOUT ROWID;

CREATE TABLE ctor (
  inductive_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  ctor_id INTEGER NOT NULL,
  PRIMARY KEY (inductive_id, position)
) WITHOUT ROWID;

CREATE TABLE extern_decl (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  module TEXT NOT NULL
);

CREATE TABLE doc_link (
  decl_id INTEGER NOT NULL,
  start_offset INTEGER NOT NULL,
  end_offset INTEGER NOT NULL,
  target_id INTEGER NOT NULL,
  PRIMARY KEY (decl_id, start_offset)
) WITHOUT ROWID;

-- section: global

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

CREATE TABLE decl (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  module_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  visibility TEXT NOT NULL,
  is_generated INTEGER NOT NULL,
  start_line INTEGER NOT NULL,
  signature_text TEXT NOT NULL,
  doc_summary TEXT
);
CREATE INDEX decl_module ON decl(module_id, start_line);

CREATE TABLE dep (
  src_id INTEGER NOT NULL,
  dst_id INTEGER NOT NULL,
  part TEXT NOT NULL,
  PRIMARY KEY (src_id, dst_id)
) WITHOUT ROWID;
CREATE INDEX dep_rev ON dep(dst_id, part, src_id);

CREATE TABLE instance (
  class_id INTEGER NOT NULL,
  instance_id INTEGER NOT NULL,
  PRIMARY KEY (class_id, instance_id)
) WITHOUT ROWID;
CREATE INDEX instance_rev ON instance(instance_id);

CREATE TABLE build (
  build_id TEXT NOT NULL,
  project_name TEXT NOT NULL,
  project_rev TEXT NOT NULL,
  toolchain TEXT NOT NULL,
  source_url_template TEXT
);

CREATE VIRTUAL TABLE name_fts USING fts5(tokens, content='', prefix='2 3');
CREATE VIRTUAL TABLE name_tri USING fts5(name, content='decl', content_rowid='id', tokenize='trigram');

CREATE VIRTUAL TABLE doc_fts USING fts5(doc, content='', tokenize='porter unicode61', prefix='2 3');

CREATE TABLE module_line (
  id INTEGER PRIMARY KEY,
  module_id INTEGER NOT NULL,
  line INTEGER NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX module_line_pos ON module_line(module_id, line);
CREATE VIRTUAL TABLE source_tri USING fts5(text, content='module_line', content_rowid='id', tokenize='trigram');
