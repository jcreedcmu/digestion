// Name tokens for identifier search (`name_fts.tokens`): a name split on '.', '_' and
// lowerCamelCase boundaries, joined by spaces. Search queries are tokenized the same way.
export function nameTokens(name: string): string {
  return name.split(/[._]/).flatMap((p) => p.split(/(?<=[\p{Ll}\p{N}])(?=\p{Lu})/u)).filter(Boolean).join(' ');
}
