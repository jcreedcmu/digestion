// Constants and paths of the D file layout (plans/data-format.md, "File layout").

export const FORMAT_VERSION = 1;

// Every global chunk file is exactly this long, except the last, which may be shorter.
export const CHUNK_SIZE = 64 * 1024;

export const GLOBAL_DIR = 'global';

export const chunkFileName = (i: number): string => `${String(i).padStart(6, '0')}.bin`;

export const chunkPath = (i: number): string => `${GLOBAL_DIR}/${chunkFileName(i)}`;

// Path of a module's database relative to the root of D, e.g.
// Mathlib.Algebra.Group.Basic -> modules/Mathlib/Algebra/Group/Basic.sqlite
export const modulePath = (moduleName: string): string =>
  `modules/${moduleName.split('.').map(encodeURIComponent).join('/')}.sqlite`;
