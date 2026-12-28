// `#/search`: one search box, results grouped by kind, and a filter for which kinds to search.

import { useEffect, useState } from 'react';
import type { Page } from '../query/types.ts';
import { api } from './client.ts';
import { ListingRow } from './Listing.tsx';
import { href, navigate, SEARCH_KINDS, type SearchKind } from './router.ts';
import { useQuery, type QueryState } from './useQuery.ts';

const LABELS: Record<SearchKind, string> = { names: 'Names', docs: 'Docstrings', source: 'Source' };

function Group<T>({ title, q, render }: { title: string; q: QueryState<Page<T>>; render: (x: T, i: number) => React.ReactNode }) {
  return (
    <section className="results">
      <h3>{title} {q.data && <span className="muted small">{q.data.items.length}{q.data.more ? '+' : ''}</span>}</h3>
      {q.error && <p className="error">{q.error.message}</p>}
      {q.loading && <p className="muted">Searching…</p>}
      {q.data && q.data.items.length === 0 && <p className="muted">No results.</p>}
      {q.data && <ul>{q.data.items.map(render)}</ul>}
      {q.data?.more && <p className="muted small">Only the first {q.data.items.length} are shown.</p>}
    </section>
  );
}

export function SearchView({ q, kinds }: { q: string; kinds: SearchKind[] }) {
  const [text, setText] = useState(q);
  useEffect(() => setText(q), [q]);
  // Searching follows typing, without adding a history entry for every keystroke.
  useEffect(() => {
    if (text === q) return;
    const t = setTimeout(() => navigate(href.search(text, kinds), { replace: true }), 200);
    return () => clearTimeout(t);
  }, [text]);

  const has = (k: SearchKind) => kinds.includes(k) && q.trim() !== '';
  const names = useQuery(has('names') ? `searchNames:${q}` : null, () => api.searchNames(q));
  const docs = useQuery(has('docs') ? `searchDocs:${q}` : null, () => api.searchDocs(q));
  const source = useQuery(has('source') ? `searchSource:${q}` : null, () => api.searchSource(q));
  const toggle = (k: SearchKind) => {
    const next = kinds.includes(k) ? kinds.filter((x) => x !== k) : SEARCH_KINDS.filter((x) => x === k || kinds.includes(x));
    if (next.length) navigate(href.search(text, next), { replace: true });
  };

  return (
    <div className="page">
      <input className="search-big" autoFocus value={text} placeholder="Search names, docstrings and source"
        onChange={(e) => setText(e.target.value)} />
      <div className="filters">
        {SEARCH_KINDS.map((k) => (
          <label key={k}><input type="checkbox" checked={kinds.includes(k)} onChange={() => toggle(k)} /> {LABELS[k]}</label>
        ))}
      </div>
      {has('names') && <Group title="Names" q={names} render={(d) => <ListingRow key={d.id} d={d} />} />}
      {has('docs') && <Group title="Docstrings" q={docs} render={(d) => <ListingRow key={d.id} d={d} />} />}
      {has('source') && (
        <Group title="Source" q={source} render={(h, i) => (
          <li key={i} className="source-hit">
            <a href={href.module(h.module, h.line)}>{h.module}:{h.line}</a>
            <code>{h.text}</code>
          </li>
        )} />
      )}
    </div>
  );
}
