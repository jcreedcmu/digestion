// A declaration as one row of a list (search results, references).

import type { DeclListing } from '../query/types.ts';
import { href } from './router.ts';

export function ListingRow({ d, extra }: { d: DeclListing; extra?: React.ReactNode }) {
  return (
    <li className="listing">
      <div>
        <span className={`kind kind-${d.kind}`}>{d.kind}</span>
        <a href={href.decl(d.name)}>{d.name}</a>
        {extra}
        <span className="muted small"> in <a href={href.module(d.module, d.startLine)}>{d.module}</a></span>
      </div>
      <code className="listing-sig">{d.signatureText}</code>
      {d.docSummary && <div className="listing-doc">{d.docSummary}</div>}
    </li>
  );
}
