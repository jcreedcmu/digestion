import { createContext, useContext } from 'react';
import type { BuildInfo } from '../data/data.ts';

export const BuildContext = createContext<BuildInfo | null>(null);
export const useBuild = () => useContext(BuildContext);

/** A link to a line of the original source, if the build gives a URL template. */
export function sourceUrl(build: BuildInfo | null, path: string, line: number): string | null {
  const t = build?.sourceUrlTemplate;
  return t ? t.replaceAll('{path}', path).replaceAll('{line}', String(line)) : null;
}
