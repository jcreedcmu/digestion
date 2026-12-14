// Backend for the VFS over a database split into fixed-size chunk files.
// `manifest` is {size, chunkSize, chunkCount}. `fetchChunk(i)` synchronously returns
// the bytes of chunk i as a Uint8Array. There is no cache: every read fetches every
// chunk it covers.

export const chunkFileName = (i) => `${String(i).padStart(6, '0')}.bin`;

export class ChunkedBackend {
  constructor(manifest, fetchChunk) {
    this.manifest = manifest;
    this.fetchChunk = fetchChunk;
    this.reads = 0;
  }

  size() {
    return this.manifest.size;
  }

  read(offset, length) {
    this.reads++;
    const { size, chunkSize } = this.manifest;
    const end = Math.min(offset + length, size);
    if (end <= offset) return new Uint8Array(0);
    const out = new Uint8Array(end - offset);
    for (let pos = offset; pos < end;) {
      const i = Math.floor(pos / chunkSize);
      const chunkStart = i * chunkSize;
      const expected = Math.min(chunkSize, size - chunkStart);
      const chunk = this.fetchChunk(i);
      if (chunk.length !== expected) throw new Error(`chunk ${i}: expected ${expected} bytes, got ${chunk.length}`);
      const from = pos - chunkStart;
      const n = Math.min(end - pos, expected - from);
      out.set(chunk.subarray(from, from + n), pos - offset);
      pos += n;
    }
    return out;
  }
}
