// Integer ids of declarations and modules (plans/data-format.md, "Identifiers"):
// the first 53 bits of the SHA-256 of the name's UTF-8 encoding, big-endian.
import { createHash } from 'node:crypto';

export function nameId(name: string): number {
  const h = createHash('sha256').update(name, 'utf8').digest();
  // 7 bytes = 56 bits; drop the low 3 to keep 53.
  let v = 0n;
  for (let i = 0; i < 7; i++) v = (v << 8n) | BigInt(h[i]);
  return Number(v >> 3n);
}
