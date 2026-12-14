// A read-only SQLite VFS whose only file is a single database served by a
// synchronous backend:
//   backend.size()              -> total size in bytes
//   backend.read(offset, len)   -> Uint8Array of up to len bytes at offset
// The backend may throw; the VFS reports that as an SQLite I/O error.

export function installReadOnlyVfs(sqlite3, vfsName, backend) {
  const { capi, wasm } = sqlite3;
  const vfs = new capi.sqlite3_vfs();
  const io = new capi.sqlite3_io_methods();
  const stats = { refusedOpens: [] };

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
    xClose: (pFile) => 0,
    xRead(pFile, pDest, n, offset64) {
      try {
        const bytes = backend.read(Number(offset64), n);
        const got = Math.min(bytes.length, n);
        const heap = wasm.heap8u();
        const dest = Number(pDest);
        heap.set(got === bytes.length ? bytes : bytes.subarray(0, got), dest);
        if (got < n) {
          heap.fill(0, dest + got, dest + n);
          return capi.SQLITE_IOERR_SHORT_READ;
        }
        return 0;
      } catch (e) {
        return capi.SQLITE_IOERR_READ;
      }
    },
    xWrite: (pFile, pSrc, n, offset64) => capi.SQLITE_READONLY,
    xTruncate: (pFile, size64) => capi.SQLITE_READONLY,
    xSync: (pFile, flags) => 0,
    xFileSize(pFile, pSize64) {
      try {
        wasm.poke(pSize64, backend.size(), 'i64');
        return 0;
      } catch (e) {
        return capi.SQLITE_IOERR_FSTAT;
      }
    },
    xLock: (pFile, lockType) => 0,
    xUnlock: (pFile, lockType) => 0,
    xCheckReservedLock(pFile, pOut) {
      wasm.poke(pOut, 0, 'i32');
      return 0;
    },
    xFileControl: (pFile, op, pArg) => capi.SQLITE_NOTFOUND,
    xSectorSize: (pFile) => 0,
    xDeviceCharacteristics: (pFile) => capi.SQLITE_IOCAP_IMMUTABLE,
  };

  const vfsMethods = {
    xOpen(pVfs, zName, pFile, flags, pOutFlags) {
      if (!(flags & capi.SQLITE_OPEN_MAIN_DB)) {
        stats.refusedOpens.push({ name: zName ? wasm.cstrToJs(zName) : null, flags });
        return capi.SQLITE_CANTOPEN;
      }
      new capi.sqlite3_file(pFile).$pMethods = io.pointer;
      if (pOutFlags) wasm.poke(pOutFlags, capi.SQLITE_OPEN_READONLY, 'i32');
      return 0;
    },
    xDelete: (pVfs, zName, syncDir) => capi.SQLITE_IOERR_DELETE,
    xAccess(pVfs, zName, flags, pOut) {
      wasm.poke(pOut, 0, 'i32');
      return 0;
    },
    xFullPathname(pVfs, zName, nOut, pOut) {
      return wasm.cstrncpy(pOut, zName, nOut) < nOut ? 0 : capi.SQLITE_CANTOPEN;
    },
    xGetLastError: (pVfs, nOut, pOut) => 0,
    xCurrentTime(pVfs, pOut) {
      wasm.poke(pOut, 2440587.5 + Date.now() / 864e5, 'double');
      return 0;
    },
    xCurrentTimeInt64(pVfs, pOut) {
      wasm.poke(pOut, 210866760000000 + Date.now(), 'i64');
      return 0;
    },
  };

  sqlite3.vfs.installVfs({
    io: { struct: io, methods: ioMethods },
    vfs: { struct: vfs, methods: vfsMethods },
  });
  return stats;
}
