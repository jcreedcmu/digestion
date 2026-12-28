// The connection to the query module, shared by every component.
//
// D is read from the URL in the page's `d` query parameter, relative to the page,
// or from `d/` next to the page when there is none.

import { connect } from '../rpc.ts';

function dataRoot(): string {
  const d = new URLSearchParams(location.search).get('d') ?? 'd/';
  return new URL(d.endsWith('/') ? d : `${d}/`, location.href).href;
}

const worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });
export const { api, ready } = connect(worker, dataRoot());
