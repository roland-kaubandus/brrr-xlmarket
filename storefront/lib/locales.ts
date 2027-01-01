// ⭐ LOCALE-LIST SSoT (HARD RULE #14 — F-klass juurfix, 2027-01-01)
//
// ÜKS koht, kus toetatud keeled on loetletud. Uus keel (nt RU) = lisa üks
// kirje siia (+ messages/<loc>.json dictionary + config/locales/<loc>.json
// profiil) → KÕIK importijad (middleware, i18n, JsonLd, revalidate, SSG-params)
// näevad uut keelt ilma koodimuudatuseta.
//
// MIKS eraldi failis (mitte i18n.ts-s): middleware.ts jookseb Edge-runtimes ja
// EI TOHI importida i18n.ts-i (see tõmbab kaasa messages/*.json ~42KB × keel).
// See moodul on SÕLTUVUSVABA (0 importi) → ohutu Edge + node + build-ajal.
//
// ENNE (F-viga): `['et','en']` oli kõvasti 6 failis laiali → uus keel oleks
// vaikselt puudunud marsruutimisest / revalidate'ist / SSG-st / JsonLd-st.

export const locales = ['et', 'en'] as const
export type Locale = (typeof locales)[number]
export const defaultLocale: Locale = 'et'

export function isValidLocale(locale: string): locale is Locale {
  return (locales as readonly string[]).includes(locale)
}

// Keele-prefiksi regex (nt /^\/(et|en)(?=\/|$)/) — ehitatakse locales-listist,
// et uus keel lisanduks automaatselt. Kasutab translateLocalePath jt.
export const LOCALE_PREFIX_RE = new RegExp(`^/(${locales.join('|')})(?=/|$)`)

// Lüli-sildid (LocaleSwitcher) — lühike suurtäht-kood, üks kirje keele kohta.
// Uus keel = lisa üks rida (nt ru: 'RU'). Fallback = locale suurtähtedega.
export const LOCALE_LABELS: Record<string, string> = {
  et: 'ET',
  en: 'EN',
}
export function localeLabel(locale: string): string {
  return LOCALE_LABELS[locale] || locale.toUpperCase()
}

// Inim-loetav keele-nimi (aria-label "Switch to …"). Uus keel = lisa rida.
export const LOCALE_ARIA: Record<string, string> = {
  et: 'Estonian',
  en: 'English',
}
