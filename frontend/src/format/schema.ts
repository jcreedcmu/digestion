// Loads the DDL in schema.sql, split into its module and global sections.
import fs from 'node:fs';

export type Schemas = { module: string; global: string };

export function loadSchemas(): Schemas {
  const text = fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const m = text.split(/^-- section: (module|global)$/m);
  // m = [preamble, name1, body1, name2, body2]
  const out: Partial<Schemas> = {};
  for (let i = 1; i < m.length; i += 2) out[m[i] as keyof Schemas] = m[i + 1];
  if (out.module === undefined || out.global === undefined) throw new Error('schema.sql: missing section');
  return out as Schemas;
}
