// Chunk fetcher for ChunkedBackend: a blocking XMLHttpRequest for one whole chunk file.
// Only usable in a Web Worker. Every response is appended to `log`.
import { chunkFileName } from './chunked-backend.js';

// Keep Resource Timing entries for every request; they tell browser-cache hits apart.
performance.setResourceTimingBufferSize?.(1_000_000);

export function httpChunkFetcher(dir, log) {
  return (i) => {
    const url = new URL(`${dir}/${chunkFileName(i)}`, self.location.href).href;
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, false);
    xhr.responseType = 'arraybuffer';
    const t0 = performance.now();
    xhr.send();
    const ms = performance.now() - t0;
    const h = (name) => xhr.getResponseHeader(name);
    const body = new Uint8Array(xhr.response ?? new ArrayBuffer(0));
    const timing = performance.getEntriesByName(url).at(-1);
    log.push({
      chunk: i, ms, status: xhr.status, length: body.length,
      // true: served by the browser's HTTP cache; null: no Resource Timing entry to tell.
      browserCache: timing ? timing.transferSize === 0 : null,
      xCache: h('X-Cache'), contentEncoding: h('Content-Encoding'),
      cacheControl: h('Cache-Control'), etag: h('ETag'), lastModified: h('Last-Modified'),
    });
    if (xhr.status !== 200) throw new Error(`chunk ${i}: HTTP ${xhr.status}`);
    return body;
  };
}
