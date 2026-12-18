import type { Language } from '@shared/settings'
import { es } from './es'
import { fr } from './fr'
import { de } from './de'

const dictionaries: Record<Language, Record<string, string> | null> = { en: null, es, fr, de }

export const LANGUAGES: { id: Language; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'es', label: 'Español' },
  { id: 'fr', label: 'Français' },
  { id: 'de', label: 'Deutsch' }
]

let current: Language = 'en'

export function setLanguage(lang: Language): void {
  current = dictionaries[lang] !== undefined ? lang : 'en'
  document.documentElement.lang = current
}

export function getLanguage(): Language {
  return current
}

/**
 * Locale for dates and numbers. English keeps the system locale (en-GB, en-US… differ in date order);
 * other languages use their own conventions.
 */
export function locale(): string | undefined {
  return current === 'en' ? undefined : current
}

/** Every language's rendering of an English string, the English included. */
export function allTranslations(key: string): string[] {
  const out = new Set([key])
  for (const dict of Object.values(dictionaries)) if (dict?.[key]) out.add(dict[key])
  return [...out]
}

/**
 * Translate an English UI string. Keys are the English text itself; `{name}` placeholders are filled from `vars`.
 * The whole UI remounts when the language changes, so plain calls are always current.
 */
export function t(key: string, vars?: Record<string, string | number>): string {
  const dict = dictionaries[current]
  let s = (dict && dict[key]) || key
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k: string) => (vars[k] !== undefined ? String(vars[k]) : m))
  return s
}
