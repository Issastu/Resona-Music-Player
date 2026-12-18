/** Lower-case, accent-free text for fast, forgiving search. */
export function fold(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
}

export function matchesAll(haystack: string, terms: string[]): boolean {
  for (const term of terms) if (!haystack.includes(term)) return false
  return true
}

export function searchTerms(query: string): string[] {
  return fold(query).split(/\s+/).filter(Boolean)
}

export const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })
