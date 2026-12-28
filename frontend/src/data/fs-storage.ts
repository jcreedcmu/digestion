// D in a local directory. Node only.

import fs from 'node:fs';
import path from 'node:path';
import { chunkPath } from '../format/layout.ts';
import type { Storage } from './storage.ts';

// sqlite-wasm rejects Node Buffers; it needs plain Uint8Arrays.
const plain = (b: Buffer) => new Uint8Array(b.buffer, b.byteOffset, b.byteLength);

export function fsStorage(dir: string): Storage {
  return {
    readChunk: (i) => plain(fs.readFileSync(path.join(dir, chunkPath(i)))),
    readFile: async (p) => plain(await fs.promises.readFile(path.join(dir, p))),
  };
}
