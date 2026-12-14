// Backend for the VFS over a database stored as fixed-size chunk files in `dir`,
// described by `manifest` ({size, chunkSize}). Each chunk a read covers is fetched whole
// with a blocking XMLHttpRequest, so this only works in a Web Worker. Caching is left to
// the browser's HTTP cache. Every chunk fetch is appended to `log`.

export const chunkFileName = (i) => `${String(i).padStart(6, '0')}.bin`;

export function chunkedBackend(dir, manifest, log) {
  const { size, chunkSize } = manifest;

  function fetchChunk(i) {
    const url = new URL(`${dir}/${chunkFileName(i)}`, self.location.href).href;
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, false);
    xhr.responseType = 'arraybuffer';
    xhr.send();
    if (xhr.status !== 200) throw new Error(`chunk ${i}: HTTP ${xhr.status}`);
    const body = new Uint8Array(xhr.response);
    // A Resource Timing entry with transferSize 0 means the browser's HTTP cache served it.
    const timing = performance.getEntriesByName(url).at(-1);
    log.push({ length: body.length, browserCache: timing?.transferSize === 0, xCache: xhr.getResponseHeader('X-Cache') });
    return body;
  }

  const backend = {
    reads: 0,
    size: () => size,
    read(offset, length) {
      backend.reads++;
      const end = Math.min(offset + length, size);
      const out = new Uint8Array(Math.max(0, end - offset));
      for (let pos = offset; pos < end;) {
        const i = Math.floor(pos / chunkSize);
        const chunk = fetchChunk(i);
        const from = pos - i * chunkSize;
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
