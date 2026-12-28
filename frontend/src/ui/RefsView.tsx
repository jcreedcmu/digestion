// `#/refs/<name>`: declarations that use a declaration, and those it uses directly.

import { useState } from 'react';
import type { DepPart } from '../query/types.ts';
import { api } from './client.ts';
import { ListingRow } from './Listing.tsx';
import { href } from './router.ts';
import { useQuery } from './useQuery.ts';

function PartFilter({ part, set }: { part: DepPart | undefined; set: (p: DepPart | undefined) => void }) {
  const opts: [DepPart | undefined, string][] = [[undefined, 'all'], ['type', 'in statement'], ['value', 'in body only']];
  return (
    <span className="filters">
      {opts.map(([p, label]) => (
        <label key={label}><input type="radio" checked={part === p} onChange={() => set(p)} /> {label}</label>
      ))}
    </span>
  );
}

function DepList({ title, name, which }: { title: string; name: string; which: 'findReferences' | 'dependencies' }) {
  const [part, setPart] = useState<DepPart | undefined>(undefined);
  const q = useQuery(`${which}:${name}:${part}`, () => api[which](name, part ? { part } : {}));
  return (
    <section className="results">
      <h3>{title} <PartFilter part={part} set={setPart} /></h3>
      {q.error && <p className="error">{q.error.message}</p>}
      {q.loading && <p className="muted">Loading…</p>}
      {q.data === null && <p className="error">No declaration named {name}.</p>}
      {q.data && q.data.items.length === 0 && <p className="muted">None.</p>}
      {q.data && (
        <ul>
          {q.data.items.map((d) => (
            <ListingRow key={d.id} d={d} extra={<span className="part">{d.part === 'type' ? 'statement' : 'body'}</span>} />
          ))}
        </ul>
      )}
      {q.data?.more && <p className="muted small">Only the first {q.data.items.length} are shown.</p>}
    </section>
  );
}

export function RefsView({ name }: { name: string }) {
  return (
    <div className="page">
      <h1>References to <a href={href.decl(name)}>{name}</a></h1>
      <DepList title="Used by" name={name} which="findReferences" />
      <DepList title="Uses" name={name} which="dependencies" />
    </div>
  );
}
