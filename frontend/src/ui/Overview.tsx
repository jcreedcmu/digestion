// `#/`: build information and the module tree.

import { useMemo, useState } from 'react';
import type { ModuleSummary } from '../query/types.ts';
import { useBuild } from './BuildContext.ts';
import { api } from './client.ts';
import { href } from './router.ts';
import { useQuery } from './useQuery.ts';

interface TreeNode {
  label: string;
  module?: ModuleSummary;
  children: Map<string, TreeNode>;
}

function buildTree(modules: ModuleSummary[]): TreeNode {
  const root: TreeNode = { label: '', children: new Map() };
  for (const m of modules) {
    let node = root;
    for (const part of m.name.split('.')) {
      let next = node.children.get(part);
      if (!next) node.children.set(part, (next = { label: part, children: new Map() }));
      node = next;
    }
    node.module = m;
  }
  return root;
}

function Tree({ node, depth }: { node: TreeNode; depth: number }) {
  const [open, setOpen] = useState(depth < 1);
  const kids = [...node.children.values()];
  return (
    <li>
      {kids.length > 0
        ? <button className="twisty" onClick={() => setOpen(!open)}>{open ? '▾' : '▸'}</button>
        : <span className="twisty" />}
      {node.module
        ? <a href={href.module(node.module.name)}>{node.label}</a>
        : <span className="tree-dir" onClick={() => setOpen(!open)}>{node.label}</span>}
      {node.module && <span className="muted small"> {node.module.nDecls} declarations</span>}
      {open && kids.length > 0 && (
        <ul>{kids.map((k) => <Tree key={k.label} node={k} depth={depth + 1} />)}</ul>
      )}
    </li>
  );
}

export function Overview() {
  const build = useBuild();
  const q = useQuery('moduleList', () => api.moduleList());
  const tree = useMemo(() => q.data && buildTree(q.data), [q.data]);
  return (
    <div className="page">
      {build && (
        <p className="muted">
          {build.projectName} at <code>{build.projectRev}</code>, built with <code>{build.toolchain}</code>
        </p>
      )}
      <h2>Modules {q.data && <span className="muted small">({q.data.length})</span>}</h2>
      {q.error && <p className="error">{q.error.message}</p>}
      {tree && <ul className="tree">{[...tree.children.values()].map((k) => <Tree key={k.label} node={k} depth={0} />)}</ul>}
    </div>
  );
}
