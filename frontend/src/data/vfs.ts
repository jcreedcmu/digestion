// A read-only SQLite VFS whose only file is a single database served by a
// synchronous backend. The backend may throw; the VFS reports that as an SQLite
// I/O error. Ported from the experiment's web/vfs.js.
import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';

export type Backend = {
  size(): number;
  // Up to `length` bytes starting at `offset`.
  read(offset: number, length: number): Uint8Array;
};

export function installReadOnlyVfs(sqlite3: Sqlite3Static, vfsName: string, backend: Backend): void {
  // The struct wrappers' typings do not cover the $-prefixed members used here.
  const capi: any = sqlite3.capi;
  const wasm: any = sqlite3.wasm;
  const vfs = new capi.sqlite3_vfs();
  const io = new capi.sqlite3_io_methods();

  io.$iVersion = 1;
  vfs.$iVersion = 2;
  vfs.$szOsFile = capi.sqlite3_file.structInfo.sizeof;
  vfs.$mxPathname = 1024;
  vfs.$zName = wasm.allocCString(vfsName);
  vfs.addOnDispose('$zName', vfs.$zName, io);

  // Borrow randomness and sleep from the build's default VFS.
  const pDefault = capi.sqlite3_vfs_find(null);
  if (pDefault) {
    const d = new capi.sqlite3_vfs(pDefault);
    vfs.$xRandomness = d.$xRandomness;
    vfs.$xSleep = d.$xSleep;
    d.dispose();
  }

  const ioMethods = {
    xClose: () => 0,
    xRead(_pFile: number, pDest: number, n: number, offset64: bigint) {
      try {
        const bytes = backend.read(Number(offset64), n);
        const got = Math.min(bytes.length, n);
        const heap: Uint8Array = wasm.heap8u();
        const dest = Number(pDest);
        heap.set(got === bytes.length ? bytes : bytes.subarray(0, got), dest);
        if (got < n) {
          heap.fill(0, dest + got, dest + n);
          return capi.SQLITE_IOERR_SHORT_READ;
        }
        return 0;
      } catch {
        return capi.SQLITE_IOERR_READ;
      }
    },
    xWrite: () => capi.SQLITE_READONLY,
    xTruncate: () => capi.SQLITE_READONLY,
    xSync: () => 0,
    xFileSize(_pFile: number, pSize64: number) {
      try {
        wasm.poke(pSize64, backend.size(), 'i64');
        return 0;
      } catch {
        return capi.SQLITE_IOERR_FSTAT;
      }
    },
    xLock: () => 0,
    xUnlock: () => 0,
    xCheckReservedLock(_pFile: number, pOut: number) {
      wasm.poke(pOut, 0, 'i32');
      return 0;
    },
    xFileControl: () => capi.SQLITE_NOTFOUND,
    xSectorSize: () => 0,
    xDeviceCharacteristics: () => capi.SQLITE_IOCAP_IMMUTABLE,
  };

  const vfsMethods = {
    xOpen(_pVfs: number, _zName: number, pFile: number, flags: number, pOutFlags: number) {
      if (!(flags & capi.SQLITE_OPEN_MAIN_DB)) return capi.SQLITE_CANTOPEN;
      new capi.sqlite3_file(pFile).$pMethods = io.pointer;
      if (pOutFlags) wasm.poke(pOutFlags, capi.SQLITE_OPEN_READONLY, 'i32');
      return 0;
    },
    xDelete: () => capi.SQLITE_IOERR_DELETE,
    xAccess(_pVfs: number, _zName: number, _flags: number, pOut: number) {
      wasm.poke(pOut, 0, 'i32');
      return 0;
    },
    xFullPathname(_pVfs: number, zName: number, nOut: number, pOut: number) {
      return wasm.cstrncpy(pOut, zName, nOut) < nOut ? 0 : capi.SQLITE_CANTOPEN;
    },
    xGetLastError: () => 0,
    xCurrentTime(_pVfs: number, pOut: number) {
      wasm.poke(pOut, 2440587.5 + Date.now() / 864e5, 'double');
      return 0;
    },
    xCurrentTimeInt64(_pVfs: number, pOut: number) {
      wasm.poke(pOut, 210866760000000 + Date.now(), 'i64');
      return 0;
    },
  };

  sqlite3.vfs.installVfs({
    io: { struct: io, methods: ioMethods },
    vfs: { struct: vfs, methods: vfsMethods },
  } as any);
}
