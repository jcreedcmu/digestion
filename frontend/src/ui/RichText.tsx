// Renders rich text (plans/data-format.md, "Rich text"): constants are links with their
// signature on hover, occurrences of one binder highlight together, and `term` spans show
// their hover text.

import { useMemo, useState, type ReactNode } from 'react';
import type { RichText as RT } from '../query/types.ts';
import { DeclHover } from './DeclHover.tsx';
import { useHover } from './Hover.tsx';
import { useModuleInfo } from './ModuleContext.ts';
import { href } from './router.ts';

type Span = RT['spans'][number];
interface Node {
  span: Span;
  children: (string | Node)[];
}

/** Arranges spans, which nest but do not otherwise overlap, into a tree over the text. */
function buildTree(text: string, spans: Span[]): (string | Node)[] {
  const sorted = [...spans].sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const root: Node = { span: [0, text.length, 'term', null], children: [] };
  const stack: Node[] = [root];
  let pos = 0;
  const emit = (to: number) => {
    if (to > pos) stack.at(-1)!.children.push(text.slice(pos, to));
    pos = Math.max(pos, to);
  };
  const close = () => {
    emit(stack.at(-1)!.span[1]);
    stack.pop();
  };
  for (const s of sorted) {
    while (stack.length > 1 && s[0] >= stack.at(-1)!.span[1]) close();
    emit(s[0]);
    const n: Node = { span: s, children: [] };
    stack.at(-1)!.children.push(n);
    stack.push(n);
  }
  while (stack.length > 1) close();
  emit(text.length);
  return root.children;
}

export function RichText({ rt, interactive = true }: { rt: RT; interactive?: boolean }) {
  const tree = useMemo(() => buildTree(rt.text, rt.spans), [rt]);
  const [activeBvar, setActiveBvar] = useState<number | null>(null);
  const info = useModuleInfo();
  const hover = useHover();

  const render = (n: string | Node, key: number): ReactNode => {
    if (typeof n === 'string') return n;
    const [, , kind, data] = n.span;
    const children = n.children.map(render);
    switch (kind) {
      case 'const': {
        const target = data === null ? undefined : info?.names[data];
        if (!target || !interactive) return <span key={key} className="const">{children}</span>;
        return (
          <a key={key} className="const" href={href.decl(target.name)} {...hover(() => <DeclHover id={data!} />)}>
            {children}
          </a>
        );
      }
      case 'bvar':
        return (
          <span key={key} className={`bvar${activeBvar === data ? ' active' : ''}`}
            onMouseEnter={() => setActiveBvar(data)} onMouseLeave={() => setActiveBvar(null)}>
            {children}
          </span>
        );
      case 'sort':
        return <span key={key} className="sort">{children}</span>;
      case 'term': {
        const h = data === null ? undefined : rt.hovers?.[data];
        if (!h || !interactive) return <span key={key}>{children}</span>;
        return (
          <span key={key} className="term" {...hover(() => <code className="sig"><RichText rt={h} interactive={false} /></code>)}>
            {children}
          </span>
        );
      }
      default:
        return <span key={key}>{children}</span>;
    }
  };
  return <>{tree.map(render)}</>;
}
