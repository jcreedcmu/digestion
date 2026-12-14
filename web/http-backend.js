// Synchronous backend for the VFS: blocking XMLHttpRequest with a Range header.
// Only usable in a Web Worker. Every response is logged for later inspection.
export class HttpBackend {
  constructor(url) {
    this.url = url;
    this.log = [];
    this.reads = 0;
    this.total = null;
  }

  request(first, last) {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', this.url, false);
    xhr.responseType = 'arraybuffer';
    xhr.setRequestHeader('Range', `bytes=${first}-${last}`);
    const t0 = performance.now();
    xhr.send();
    const ms = performance.now() - t0;
    const h = (name) => xhr.getResponseHeader(name);
    const body = new Uint8Array(xhr.response ?? new ArrayBuffer(0));
    const entry = {
      first, last, ms, status: xhr.status, length: body.length,
      contentRange: h('Content-Range'), contentEncoding: h('Content-Encoding'),
      cacheControl: h('Cache-Control'), etag: h('ETag'), lastModified: h('Last-Modified'),
    };
    this.log.push(entry);
    if (xhr.status !== 206) throw new Error(`expected 206 for bytes ${first}-${last}, got ${xhr.status}`);
    const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(entry.contentRange ?? '');
    if (!m || Number(m[1]) !== first || Number(m[2]) !== last || body.length !== last - first + 1) {
      throw new Error(`bad range response for ${first}-${last}: ${entry.contentRange}, ${body.length} bytes`);
    }
    return { body, total: Number(m[3]) };
  }

  size() {
    if (this.total === null) this.total = this.request(0, 0).total;
    return this.total;
  }

  read(offset, length) {
    this.reads++;
    const end = Math.min(offset + length, this.size());
    if (end <= offset) return new Uint8Array(0);
    return this.request(offset, end - 1).body;
  }
}
