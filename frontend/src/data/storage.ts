// Where D comes from. The global database is read chunk by chunk, synchronously (SQLite's
// VFS calls are synchronous); module databases are read whole, asynchronously.

import { chunkPath } from '../format/layout.ts';

export interface Storage {
  /** Chunk i of the global database. */
  readChunk(i: number): Uint8Array;
  /** A whole file, by its path relative to the root of D. */
  readFile(path: string): Promise<Uint8Array>;
}

/**
 * D served over HTTP from `root` (an absolute URL ending in '/'). Chunks are fetched with
 * blocking XMLHttpRequests, so this only works in a Web Worker.
 */
export function httpStorage(root: string): Storage {
  return {
    readChunk(i) {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', new URL(chunkPath(i), root).href, false);
      xhr.responseType = 'arraybuffer';
      xhr.send();
      if (xhr.status !== 200) throw new Error(`chunk ${i}: HTTP ${xhr.status}`);
      return new Uint8Array(xhr.response);
    },
    async readFile(path) {
      const url = new URL(path, root).href;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}
