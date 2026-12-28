// Hover content for a declaration: its signature and docstring summary.

import { api } from './client.ts';
import { useModuleInfo } from './ModuleContext.ts';
import { RichText } from './RichText.tsx';
import { useQuery } from './useQuery.ts';

export function DeclHover({ id }: { id: number }) {
  const info = useModuleInfo();
  const local = info?.decls.get(id);
  const remote = useQuery(local ? null : `declListings:${id}`, () => api.declListings([id]));
  if (local) {
    return (
      <>
        <code className="sig"><RichText rt={local.signature} interactive={false} /></code>
        {local.docstring && <div className="hover-doc">{local.docstring.split(/\n\s*\n/)[0]}</div>}
      </>
    );
  }
  if (remote.loading) return <span className="muted">…</span>;
  const d = remote.data?.[0];
  if (!d) return <span className="muted">{info?.names[id]?.name ?? 'Unknown declaration'}</span>;
  return (
    <>
      <code className="sig">{d.signatureText}</code>
      <div className="muted">{d.module}</div>
      {d.docSummary && <div className="hover-doc">{d.docSummary}</div>}
    </>
  );
}
