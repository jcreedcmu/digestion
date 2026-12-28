// The global database as fixed-size chunk files: splitting a database into
// chunks, and a VFS backend that reads it back through a synchronous chunk fetcher.
import { CHUNK_SIZE } from '../format/layout.ts';
import type { Backend } from './vfs.ts';

export function splitIntoChunks(bytes: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let pos = 0; pos < bytes.length; pos += CHUNK_SIZE) out.push(bytes.subarray(pos, pos + CHUNK_SIZE));
  return out;
}

// Size of an SQLite database in bytes, from its 100-byte header: the page size
// (offset 16, big-endian, where 1 means 65536) times the page count (offset 28).
export function dbSizeFromHeader(header: Uint8Array): number {
  if (header.length < 100) throw new Error('database header is too short');
  const v = new DataView(header.buffer, header.byteOffset, 100);
  const raw = v.getUint16(16);
  const pageSize = raw === 1 ? 65536 : raw;
  return pageSize * v.getUint32(28);
}

// `fetchChunk(i)` returns the whole of chunk i, synchronously, or throws.
export function chunkedBackend(fetchChunk: (i: number) => Uint8Array): Backend & { reads: number } {
  let size: number | undefined;
  const backend = {
    reads: 0,
    size(): number {
      size ??= dbSizeFromHeader(fetchChunk(0));
      return size;
    },
    read(offset: number, length: number): Uint8Array {
      backend.reads++;
      const end = Math.min(offset + length, backend.size());
      const out = new Uint8Array(Math.max(0, end - offset));
      for (let pos = offset; pos < end;) {
        const i = Math.floor(pos / CHUNK_SIZE);
        const chunk = fetchChunk(i);
        const from = pos - i * CHUNK_SIZE;
        const n = Math.min(end - pos, chunk.length - from);
        if (n <= 0) throw new Error(`chunk ${i} is too short`);
        out.set(chunk.subarray(from, from + n), pos - offset);
        pos += n;
      }
      return out;
    },
  };
  return backend;
}
