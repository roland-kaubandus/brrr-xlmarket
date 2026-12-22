// locale-profile.ts — LOCALE-PROFIIL loader (HARD RULE #14 Faas 0).
//
// SSoT = config/locales/*.json (repo-root); committed koopia = lib/locale/locales.generated.json
// (gen-locale-profiles.mjs — konteiner EI näe repo-rooti build-ajal). Uus keel = uus profiil-fail
// + rerun generator → 0 koodimuudatust siin.
//
// Kood loeb localeProfile(locale) — EI SISALDA `if (locale === "et")` / Intl-string-ternaari.
import profiles from "./locale/locales.generated.json"
import { defaultLocale } from "./i18n"

export interface LocaleProfile {
  locale: string
  label: string
  /** BCP-47 tag Intl.NumberFormat/DateTimeFormat jaoks (nt "et-EE"). */
  intlLocale: string
  number: { decimal: string; thousands: string }
  currency: { code: string; position: "before" | "after"; spaceBeforeSymbol: boolean }
  units: Record<string, string>
  /** Ühiku-teisenduse erand-sõnad kategooriate kaupa (metric-transform loeb siit, EI kõvasti regexist). */
  unitExceptionWords: Record<string, string[]>
  /** Spetsitabeli SILDID kanoonilise võtme kaupa (PDP spec-labels — väärtus tuleb keele-allikast, silt siit). */
  specLabels: Record<string, string>
  /**
   * KM-reegel riigi/lehe profiilist (HARD RULE #14 — KM-reeglid profiilis, MITTE koodis).
   * EE-pood: rate 0.24, reverseChargeEnabled false (kõigile 24% Eesti KM — ka EL-firmadele).
   * Uus riik = uus profiil oma rate/reverseChargeEnabled väärtusega → 0 koodimuudatust.
   */
  vat: { shopCountry: string; rate: number; reverseChargeEnabled: boolean }
}

const TABLE = profiles as unknown as Record<string, LocaleProfile>

/** Locale-profiil. Tundmatu/puuduv locale → vaikeprofiil (defaultLocale). */
export function localeProfile(locale?: string): LocaleProfile {
  const key = locale && TABLE[locale] ? locale : defaultLocale
  return TABLE[key]
}

/** Intl BCP-47 tag — ainus koht, kust kood number/kuupäeva-vormingu locale saab. */
export function intlLocaleOf(locale?: string): string {
  return localeProfile(locale).intlLocale
}
