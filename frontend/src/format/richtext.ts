// The rich text JSON format for pretty-printed terms (plans/data-format.md,
// "Rich text"). Offsets are UTF-16 code units into `text`.

export type SpanKind = 'const' | 'bvar' | 'sort' | 'term';

export type Span = [start: number, end: number, kind: SpanKind, data: number | null];

export type RichText = {
  text: string;
  spans: Span[];
  hovers?: RichText[];
};

// Declaration ids referenced by `const` spans, including those in hovers.
export function constIds(rt: RichText): number[] {
  const out: number[] = [];
  const walk = (r: RichText) => {
    for (const [, , kind, data] of r.spans) if (kind === 'const' && data !== null) out.push(data);
    for (const h of r.hovers ?? []) walk(h);
  };
  walk(rt);
  return out;
}
