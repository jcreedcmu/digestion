// The source of a module, with line numbers. Identifiers that resolve to a declaration
// are links (jump to definition) with the target's signature on hover. Clicking anywhere
// else selects the declaration at that position.

import { memo, useMemo } from 'react';
import type { Decl, ModuleSource, SourceRef } from '../query/types.ts';
import { DeclHover } from './DeclHover.tsx';
import { useHover } from './Hover.tsx';
import { useModuleInfo } from './ModuleContext.ts';
import { href } from './router.ts';

/** UTF-16 column of the pointer within `el`'s text, or null if it is not over `el`. */
function columnAt(e: React.MouseEvent, el: HTMLElement): number | null {
  let node: Node | null = null;
  let offset = 0;
  if (document.caretPositionFromPoint) {
    const p = document.caretPositionFromPoint(e.clientX, e.clientY);
    if (p) [node, offset] = [p.offsetNode, p.offset];
  } else if (document.caretRangeFromPoint) {
    const r = document.caretRangeFromPoint(e.clientX, e.clientY);
    if (r) [node, offset] = [r.startContainer, r.startOffset];
  }
  if (!node || !el.contains(node)) return null;
  const r = document.createRange();
  r.setStart(el, 0);
  r.setEnd(node, offset);
  return r.toString().length;
}

const NO_REFS: SourceRef[] = [];

const Line = memo(function Line({ n, text, refs, cls }: { n: number; text: string; refs: SourceRef[]; cls: string }) {
  const info = useModuleInfo()!;
  const hover = useHover();
  const parts = [];
  let pos = 0;
  for (const r of refs) {
    if (r.colStart < pos) continue;
    parts.push(text.slice(pos, r.colStart));
    const target = info.names[r.declId];
    const t = text.slice(r.colStart, r.colEnd);
    parts.push(target
      ? <a key={r.colStart} className={r.isDef ? 'ref def' : 'ref'} href={href.decl(target.name)}
          {...hover(() => <DeclHover id={r.declId} />)}>{t}</a>
      : t);
    pos = r.colEnd;
  }
  parts.push(text.slice(pos));
  return (
    <div className={`line${cls}`} id={`L${n}`} data-line={n}>
      <a className="ln" href={href.module(info.module, n)}>{n}</a>
      <span className="code">{parts}</span>
    </div>
  );
});

export function SourcePane({ source, selected, targetLine, onPick }: {
  source: ModuleSource;
  selected: Decl | undefined;
  targetLine: number | undefined;
  onPick: (line: number, col: number) => void;
}) {
  const refsByLine = useMemo(() => {
    const m = new Map<number, SourceRef[]>();
    for (const r of source.refs) {
      const list = m.get(r.line) ?? [];
      list.push(r);
      m.set(r.line, list);
    }
    return m;
  }, [source]);

  const onClick = (e: React.MouseEvent) => {
    const t = e.target as Element;
    if (t.closest('a')) return;
    const lineEl = t.closest<HTMLElement>('.line');
    const code = lineEl?.querySelector<HTMLElement>('.code');
    if (!lineEl || !code) return;
    if (window.getSelection()?.toString()) return;
    onPick(Number(lineEl.dataset.line), columnAt(e, code) ?? 0);
  };

  return (
    <div className="source" onClick={onClick}>
      {source.lines.map((text, i) => {
        const n = i + 1;
        const inSel = selected && n >= selected.startLine && n <= selected.endLine;
        const cls = `${inSel ? ' sel' : ''}${n === targetLine ? ' target' : ''}`;
        return <Line key={n} n={n} text={text} refs={refsByLine.get(n) ?? NO_REFS} cls={cls} />;
      })}
    </div>
  );
}
