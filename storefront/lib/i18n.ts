// locale-list SSoT elab lib/locales.ts-s (sõltuvusvaba, Edge-ohutu) — vt sealset
// kommentaari. i18n.ts re-ekspordib need import-ergonoomika huvides.
import { locales, defaultLocale, isValidLocale, LOCALE_PREFIX_RE } from './locales'
import type { Locale } from './locales'
export { locales, defaultLocale, isValidLocale }
export type { Locale }

import etMessages from '@/messages/et.json'
import enMessages from '@/messages/en.json'

// Record<Locale,…> → kui locales-listi lisandub keel (nt 'ru') ilma dictionary'ta,
// annab TS build-vea siin (kohustuslik ru.json). Kaitse HARD #14 vastu.
const dictionaries: Record<Locale, Record<string, any>> = {
  et: etMessages,
  en: enMessages,
}

export function getTranslations(locale: Locale): Record<string, any> {
  return dictionaries[locale] || dictionaries[defaultLocale]
}

// Helper to get nested translation by dot path
export function t(translations: Record<string, any>, key: string): string {
  const parts = key.split('.')
  let current: any = translations
  for (const part of parts) {
    if (current == null) return key
    current = current[part]
  }
  return typeof current === 'string' ? current : key
}

// Nagu t(), aga asendab {placeholder}'id. t()-l endal pole interpolatsiooni,
// seega ühes kohas siin (mitte hajutatud .replace'id call-site'ides).
export function tf(
  translations: Record<string, any>,
  key: string,
  vars: Record<string, string | number>,
): string {
  let s = t(translations, key)
  for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, String(v))
  return s
}

// Build localized href - prepends /{locale} to path
export function localePath(locale: Locale, path: string): string {
  const clean = translateLocalePath(path, locale)
  return clean
}

// Route segment for category pages. Both locales use the Estonian segment
// `kategooriad` — the storefront ships English UI text but EE routing slugs
// (matches /toode, /ostukorv, /tellimus). The English plural `categories` is
// kept ONLY as a legacy 308 redirect in next.config.ts to honour external
// inbound links. Generating `/en/categories/...` from internal links would
// force every clicked link through that redirect hop and inflate redirect
// chains in crawlers, so we always emit `/kategooriad/`.
// Kõik keeled kasutavad EE-marsruuti `kategooriad` (vt ülal). Üks konstant →
// uus keel ei vaja siin kirjet (RU-ohutu automaatselt).
const CATEGORY_SEGMENT = "kategooriad"

export function categoryPath(locale: Locale, handle?: string): string {
  return `/${locale}/${CATEGORY_SEGMENT}${handle ? `/${handle}` : ""}`
}

export function branchPath(locale: Locale, slug: string): string {
  return `/${locale}/haru/${slug}`
}

// SSoT locale-aware category-name derivation lives in a pure, dependency-free
// module (testable in isolation); re-exported here for import ergonomics.
export { categoryName } from "./category-name"

export function translateLocalePath(path: string, locale: Locale): string {
  const withoutLocale = path.replace(LOCALE_PREFIX_RE, "")
  const translated = withoutLocale
    .replace(/^\/categories(?=\/|$)/, `/${CATEGORY_SEGMENT}`)
    .replace(/^\/kategooriad(?=\/|$)/, `/${CATEGORY_SEGMENT}`)
  return `/${locale}${translated || ""}`
}
