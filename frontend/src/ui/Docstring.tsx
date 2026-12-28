// Renders a docstring as Markdown, with its doc links as links and $...$ / $$...$$ math
// rendered by KaTeX. Raw HTML in docstrings is shown as text.

import katex from 'katex';
import { Marked, type TokenizerAndRendererExtension } from 'marked';
import { useMemo } from 'react';
import type { DeclRef, DocLink } from '../query/types.ts';
import { href } from './router.ts';

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const math: TokenizerAndRendererExtension = {
  name: 'math',
  level: 'inline',
  start: (src) => src.indexOf('$'),
  tokenizer(src) {
    const m = /^\$\$([^$]+?)\$\$|^\$([^$\n]+?)\$/.exec(src);
    if (m) return { type: 'math', raw: m[0], text: m[1] ?? m[2], display: m[1] !== undefined };
  },
  renderer: (t) => katex.renderToString(t.text, { displayMode: t.display, throwOnError: false }),
};

const marked = new Marked({
  extensions: [math],
  renderer: { html: ({ text }) => escapeHtml(text) },
});

/** The docstring with each doc link turned into a Markdown link around its code span. */
function withLinks(doc: string, links: DocLink[], names: Record<number, DeclRef>): string {
  let out = doc;
  for (const l of [...links].sort((a, b) => b.start - a.start)) {
    const target = names[l.targetId];
    if (!target) continue;
    // A link may cover the code span's backticks or just the text between them.
    let [start, end] = [l.start, l.end];
    if (out[start] !== '`' && out[start - 1] === '`' && out[end] === '`') [start, end] = [start - 1, end + 1];
    out = `${out.slice(0, start)}[${out.slice(start, end)}](${href.decl(target.name)})${out.slice(end)}`;
  }
  return out;
}

export function Docstring({ doc, links, names }: { doc: string; links: DocLink[]; names: Record<number, DeclRef> }) {
  const html = useMemo(() => marked.parse(withLinks(doc, links, names), { async: false }), [doc, links, names]);
  return <div className="doc" dangerouslySetInnerHTML={{ __html: html }} />;
}
