// The module view: the presentation (declarations as doc-gen4 shows them) beside the
// source. Selecting a declaration in either pane scrolls the other to it and highlights it.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Decl } from '../query/types.ts';
import { sourceUrl, useBuild } from './BuildContext.ts';
import { api } from './client.ts';
import { DeclCard } from './DeclCard.tsx';
import { Docstring } from './Docstring.tsx';
import { ModuleContext, type ModuleInfo } from './ModuleContext.ts';
import { href, navigate } from './router.ts';
import { SourcePane } from './SourcePane.tsx';
import { useQuery } from './useQuery.ts';

type Origin = 'presentation' | 'source' | null;

/** Scrolls `container` so that `el` is near its top. */
function scrollTo(container: HTMLElement | null, el: Element | null | undefined, margin = 48) {
  if (!container || !el) return;
  const top = el.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
  container.scrollTo({ top: Math.max(0, top - margin) });
}

export function ModuleView({ module, selectName, line }: { module: string; selectName?: string; line?: number }) {
  const declsQ = useQuery(`moduleDecls:${module}`, () => api.moduleDecls(module));
  const sourceQ = useQuery(`moduleSource:${module}`, () => api.moduleSource(module));
  const build = useBuild();
  const [showGenerated, setShowGenerated] = useState(false);
  const origin = useRef<Origin>(null);
  const presRef = useRef<HTMLDivElement>(null);
  const srcRef = useRef<HTMLDivElement>(null);

  const m = declsQ.data;
  const info: ModuleInfo | null = useMemo(() => m ? {
    module, names: m.names, decls: new Map(m.decls.map((d) => [d.id, d])),
  } : null, [m, module]);
  const selected: Decl | undefined = selectName ? m?.decls.find((d) => d.name === selectName) : undefined;
  const ready = !!m && !!sourceQ.data;

  useEffect(() => {
    if (!ready) return;
    const from = origin.current;
    origin.current = null;
    if (selected) {
      if (from !== 'presentation') scrollTo(presRef.current, presRef.current?.querySelector(`#decl-${selected.id}`), 8);
      if (from !== 'source') scrollTo(srcRef.current, srcRef.current?.querySelector(`#L${selected.startLine}`));
    } else if (line) {
      scrollTo(srcRef.current, srcRef.current?.querySelector(`#L${line}`), 120);
    }
  }, [ready, selected?.id, line]);

  if (declsQ.error || sourceQ.error) return <p className="error">{(declsQ.error ?? sourceQ.error)!.message}</p>;
  if (m === null || sourceQ.data === null) return <p className="error">No module named {module}.</p>;
  if (!ready || !info) return <p className="muted">Loading {module}…</p>;

  const select = (d: { name: string }, from: Origin) => {
    origin.current = from;
    navigate(href.decl(d.name));
  };
  const pick = async (ln: number, col: number) => {
    const d = await api.declAt(module, ln, col, { includeGenerated: showGenerated });
    if (d) select(d, 'source');
  };
  const visible = m.decls.filter((d) => showGenerated || !d.isGenerated || d.id === selected?.id);
  const url = sourceUrl(build, m.path, 1);

  return (
    <ModuleContext value={info}>
      <div className="module-view">
        <div className="pane presentation" ref={presRef}>
          <div className="module-head">
            <h1>{m.name}</h1>
            <div className="muted">
              {url ? <a href={url}>{m.path}</a> : m.path}
              <label className="toggle">
                <input type="checkbox" checked={showGenerated} onChange={(e) => setShowGenerated(e.target.checked)} />
                show generated declarations
              </label>
            </div>
            {m.moduleDoc && <Docstring doc={m.moduleDoc} links={m.moduleDocLinks} names={m.names} />}
          </div>
          {visible.map((d) => (
            <DeclCard key={d.id} decl={d} selected={d.id === selected?.id} onSelect={() => select(d, 'presentation')} />
          ))}
        </div>
        <div className="pane source-pane" ref={srcRef}>
          <SourcePane source={sourceQ.data!} selected={selected} targetLine={line} onPick={pick} />
        </div>
      </div>
    </ModuleContext>
  );
}

/**
 * `#/mod/<module>` and `#/decl/<name>`. Both render the same component, so moving between
 * them within one module keeps the view and its scroll positions.
 */
export function ModulePage({ route }: { route: { view: 'module'; module: string; line?: number } | { view: 'decl'; name: string } }) {
  const name = route.view === 'decl' ? route.name : null;
  const q = useQuery(name === null ? null : `declByName:${name}`, () => api.declByName(name!));
  // While a lookup is in flight, keep showing the previous module.
  const last = useRef<string | undefined>(undefined);
  const module = route.view === 'module' ? route.module : q.data?.module ?? (q.loading ? last.current : undefined);
  if (module) last.current = module;
  if (q.error) return <p className="error">{q.error.message}</p>;
  if (name !== null && q.data === null) return <p className="error">No declaration named {name}.</p>;
  if (!module) return <p className="muted">Looking up {name}…</p>;
  return (
    <ModuleView key={module} module={module} selectName={name !== null && q.data ? name : undefined}
      line={route.view === 'module' ? route.line : undefined} />
  );
}
