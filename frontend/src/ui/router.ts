// Routes live in the URL fragment. They are a public interface: other sites link into them.
//
//   #/                                    project overview
//   #/mod/<Module.Name>                   module view
//   #/mod/<Module.Name>?L<line>           module view at a source line
//   #/decl/<Decl.Name>                    declaration, within its module view
//   #/search?q=<text>&in=names,docs,source
//   #/refs/<Decl.Name>                    references to a declaration

import { useSyncExternalStore } from 'react';

export type SearchKind = 'names' | 'docs' | 'source';
export const SEARCH_KINDS: SearchKind[] = ['names', 'docs', 'source'];

export type Route =
  | { view: 'overview' }
  | { view: 'module'; module: string; line?: number }
  | { view: 'decl'; name: string }
  | { view: 'search'; q: string; in: SearchKind[] }
  | { view: 'refs'; name: string }
  | { view: 'notFound'; hash: string };

const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export function parseRoute(hash: string): Route {
  const h = hash.replace(/^#/, '');
  if (h === '' || h === '/') return { view: 'overview' };
  const [path, query = ''] = h.split(/\?(.*)/s);
  let m;
  if ((m = path.match(/^\/mod\/(.+)$/))) {
    const line = query.match(/^L(\d+)$/);
    return { view: 'module', module: decode(m[1]), ...(line ? { line: Number(line[1]) } : {}) };
  }
  if ((m = path.match(/^\/decl\/(.+)$/))) return { view: 'decl', name: decode(m[1]) };
  if ((m = path.match(/^\/refs\/(.+)$/))) return { view: 'refs', name: decode(m[1]) };
  if (path === '/search') {
    const p = new URLSearchParams(query);
    const kinds = (p.get('in') ?? SEARCH_KINDS.join(',')).split(',').filter((k): k is SearchKind =>
      (SEARCH_KINDS as string[]).includes(k));
    return { view: 'search', q: p.get('q') ?? '', in: kinds.length ? kinds : SEARCH_KINDS };
  }
  return { view: 'notFound', hash };
}

// Names are encoded whole, so a '?' or '/' in a name cannot be misread. '.' is left as is.
const enc = encodeURIComponent;

export const href = {
  overview: () => '#/',
  module: (module: string, line?: number) => `#/mod/${enc(module)}${line ? `?L${line}` : ''}`,
  decl: (name: string) => `#/decl/${enc(name)}`,
  refs: (name: string) => `#/refs/${enc(name)}`,
  search: (q: string, kinds: SearchKind[] = SEARCH_KINDS) =>
    `#/search?${new URLSearchParams({ q, in: kinds.join(',') }).toString().replaceAll('%2C', ',')}`,
};

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
window.addEventListener('hashchange', notify);

/** Goes to `hash`, adding a history entry unless `replace` is set. */
export function navigate(hash: string, opts: { replace?: boolean } = {}): void {
  if (opts.replace) {
    history.replaceState(null, '', hash);
    notify();
  } else {
    location.hash = hash;
  }
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The current location fragment; components derive their route from it. */
export function useHash(): string {
  return useSyncExternalStore(subscribe, () => location.hash);
}
