// Building FTS5 MATCH expressions from what the user typed.

import { nameTokens } from '../format/names.ts';

// Common English words dropped from docstring queries.
const STOPWORDS = new Set(`a an and are as at be but by for if in into is it no not of on or such that the their
  then there these they this to was will with`.split(/\s+/));

/** An FTS5 string literal: the text in double quotes, with inner double quotes doubled. */
export const quoteFts = (s: string) => `"${s.replaceAll('"', '""')}"`;

/** Every token of the query, tokenized like the names in `name_fts`, as a prefix; null if there are none. */
export function nameMatchExpression(q: string): string | null {
  const tokens = nameTokens(q).split(' ').filter((t) => /[\p{L}\p{N}]/u.test(t));
  return tokens.length ? tokens.map((t) => `${quoteFts(t)}*`).join(' ') : null;
}

/** Every word of the query that is not a stopword, as a prefix; null if there are none. */
export function docMatchExpression(q: string): string | null {
  const words = (q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !STOPWORDS.has(w));
  return words.length ? words.map((w) => `${quoteFts(w)}*`).join(' ') : null;
}
