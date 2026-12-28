// Types of the values the query module returns. All are plain JSON-serializable data.

import type { RichText } from '../format/richtext.ts';

export type { RichText };

/** A list result that may have been cut off at the requested limit. */
export interface Page<T> {
  items: T[];
  /** True when more items were available than `limit`. */
  more: boolean;
}

export interface ModuleSummary {
  id: number;
  name: string;
  path: string;
  nLines: number;
  nDecls: number;
}

/** Enough to label and link a declaration. */
export interface DeclRef {
  id: number;
  name: string;
  kind: string;
  module: string;
}

/** A declaration as listed in search results and reference lists, from the global database. */
export interface DeclListing extends DeclRef {
  visibility: string;
  isGenerated: boolean;
  startLine: number;
  signatureText: string;
  docSummary: string | null;
}

export interface DocLink {
  start: number;
  end: number;
  targetId: number;
}

export interface Field {
  position: number;
  name: string;
  projectionId: number;
  type: RichText;
  inheritedFrom: number | null;
}

/** A declaration with everything needed to display it, from its module database. */
export interface Decl {
  id: number;
  name: string;
  kind: string;
  visibility: string;
  noncomputable: boolean;
  startLine: number;
  startCol: number;
  endLine: number;
  endCol: number;
  nameLine: number | null;
  nameCol: number | null;
  signature: RichText;
  docstring: string | null;
  docLinks: DocLink[];
  attributes: string[];
  parentId: number | null;
  isGenerated: boolean;
  /** For structures and classes. */
  fields: Field[];
  /** For inductive types: constructor ids, in order. */
  ctors: number[];
}

export interface ModuleDecls {
  name: string;
  path: string;
  moduleDoc: string | null;
  moduleDocLinks: DocLink[];
  /** In source order. */
  decls: Decl[];
  /**
   * Every declaration this module defines or references, by id, for link targets and
   * labels. Covers the ids in signatures, field types, doc links and source refs.
   */
  names: Record<number, DeclRef>;
}

export interface SourceRef {
  line: number;
  colStart: number;
  colEnd: number;
  declId: number;
  isDef: boolean;
}

export interface ModuleSource {
  /** lines[i] is line i + 1. */
  lines: string[];
  /** Sorted by line, then column. */
  refs: SourceRef[];
}

export interface SourceHit {
  module: string;
  line: number;
  text: string;
}

export type DepPart = 'type' | 'value';

export interface DeclLocation {
  module: string;
  decl: Decl;
}
