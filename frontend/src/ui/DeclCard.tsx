// One declaration in the presentation pane, displayed as doc-gen4 does: kind, name and
// signature, docstring, attributes, and fields or constructors.

import type { Decl } from '../query/types.ts';
import { Docstring } from './Docstring.tsx';
import { useModuleInfo } from './ModuleContext.ts';
import { RichText } from './RichText.tsx';
import { href } from './router.ts';

export function DeclCard({ decl, selected, onSelect }: { decl: Decl; selected: boolean; onSelect: () => void }) {
  const info = useModuleInfo()!;
  const nameOf = (id: number | null) => (id === null ? undefined : info.names[id]?.name);
  return (
    <section id={`decl-${decl.id}`} className={`decl${selected ? ' selected' : ''}${decl.isGenerated ? ' generated' : ''}`}
      onClick={(e) => { if (!(e.target as Element).closest('a')) onSelect(); }}>
      <header>
        <span className={`kind kind-${decl.kind}`}>{decl.kind}</span>
        {decl.visibility !== 'public' && <span className="modifier">{decl.visibility}</span>}
        {decl.noncomputable && <span className="modifier">noncomputable</span>}
        <a className="decl-name" href={href.decl(decl.name)}>{decl.name}</a>
        <span className="spacer" />
        <a className="small" href={href.refs(decl.name)}>references</a>
        <a className="small" href={href.module(info.module, decl.startLine)}>line {decl.startLine}</a>
      </header>
      {decl.attributes.length > 0 && <div className="attrs">@[{decl.attributes.join(', ')}]</div>}
      <pre className="sig"><RichText rt={decl.signature} /></pre>
      {decl.docstring && <Docstring doc={decl.docstring} links={decl.docLinks} names={info.names} />}
      {decl.fields.length > 0 && (
        <div className="members">
          <div className="members-title">Fields</div>
          {decl.fields.map((f) => (
            <div key={f.position} className="member">
              <code><a href={href.decl(nameOf(f.projectionId) ?? `${decl.name}.${f.name}`)}>{f.name}</a> : <RichText rt={f.type} /></code>
              {f.inheritedFrom !== null && <span className="muted"> inherited from {nameOf(f.inheritedFrom) ?? 'a parent'}</span>}
            </div>
          ))}
        </div>
      )}
      {decl.ctors.length > 0 && (
        <div className="members">
          <div className="members-title">Constructors</div>
          {decl.ctors.map((id) => {
            const c = info.decls.get(id);
            return (
              <div key={id} className="member">
                {c ? <code><RichText rt={c.signature} /></code> : <code>{nameOf(id) ?? id}</code>}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
