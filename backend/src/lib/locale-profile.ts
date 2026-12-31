// locale-profile.ts — backend LOCALE-PROFIIL loader (HARD RULE #14 Faas 3).
//
// SSoT = config/locales/*.json (repo-root); committed koopia = locales.generated.ts
// (gen-locale-profiles.mjs). Backend: medusa build = tsc per-fail (EI bundle .json) →
// .ts-koopia kompileerub .js-ks ja on alati runtime'is (vrd storefront, mis loeb .json-i,
// kuna Next.js bundler inline'ib JSON-importi).
//
// Kood loeb localeProfile(locale)/decimalMark(locale) — EI hardcode kümnend/vorming-stringe.
// Uus keel = uus config/locales/<xx>.json + rerun generator → 0 koodimuudatust siin.
import LOCALES from "./locales.generated.js"

export interface LocaleProfile {
  locale: string
  label: string
  /** BCP-47 tag Intl.NumberFormat/DateTimeFormat jaoks (nt "et-EE"). */
  intlLocale: string
  number: { decimal: string; thousands: string }
  currency: { code: string; position: "before" | "after"; spaceBeforeSymbol: boolean }
  units: Record<string, string>
  unitExceptionWords: Record<string, string[]>
  specLabels: Record<string, string>
  // NB: KM-reegel (vat) EI ole enam locale-profiilis — liikus saidi-profiilile (site-profile.ts,
  // Järk 1a). Riik ≠ keel (HARD RULE #14). Kasuta activeSite().vat / shopVatRate().
}

const DEFAULT_LOCALE = "et"
const TABLE = LOCALES as unknown as Record<string, LocaleProfile>

/** Locale-profiil. Tundmatu/puuduv locale → vaikeprofiil (DEFAULT_LOCALE). */
export function localeProfile(locale?: string): LocaleProfile {
  const key = locale && TABLE[locale] ? locale : DEFAULT_LOCALE
  return TABLE[key]
}

/** Intl BCP-47 tag — ainus koht, kust backend number/kuupäeva-vormingu locale saab. */
export function intlLocaleOf(locale?: string): string {
  return localeProfile(locale).intlLocale
}

/** Kümnendmärk profiilist (ET="," · EN="." · ES=","). Ainus koht, kust backend kümnendi saab. */
export function decimalMark(locale?: string): string {
  return localeProfile(locale).number.decimal
}
