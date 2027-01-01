// admin-format.ts — XL Admini vormingu SSoT (HARD RULE #14).
//
// XL Admin on praegu ET-ainus, AGA number/raha/kuupäeva vorming EI tohi olla koodi
// kõvasti kirjutatud ("et-EE", manuaalne " €", `.replace(".",",")`). Kõik käib läbi
// locale-profiili (config/locales/*.json) → uus admin-keel = profiil-fail, 0 koodimuudatust.
//
// ADMIN_LOCALE = admini kuva-keel. Üks koht; kui admin kunagi mitmekeelne → muuda siin/profiilist.
import { localeProfile, intlLocaleOf } from "./locale-profile"

const ADMIN_LOCALE = "et"

function intl(): string {
  return intlLocaleOf(ADMIN_LOCALE)
}

/** Raha sentidest: 1234 → "12,34 €" (profiili intlLocale + valuuta). */
export function adminEur(cents: number | null | undefined): string {
  const n = (cents ?? 0) / 100
  return adminEurFromNumber(n)
}

/** Raha täisühikutest (eurodes): 12.34 → "12,34 €". */
export function adminEurFromNumber(n: number | null | undefined): string {
  return new Intl.NumberFormat(intl(), {
    style: "currency",
    currency: localeProfile(ADMIN_LOCALE).currency.code,
    useGrouping: true,
  }).format(n ?? 0)
}

/** Protsent murrust: 0.15 → "15,0 %" (korrutatakse 100-ga). */
export function adminPct(frac: number | null | undefined, digits = 1): string {
  return (
    ((frac ?? 0) * 100).toLocaleString(intl(), {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }) + " %"
  )
}

/** Protsent juba-protsendina (nt 12.3 → "12,3%"): ainult kümnendmärk profiilist. */
export function adminPctValue(pct: number | string | null | undefined): string {
  const mark = localeProfile(ADMIN_LOCALE).number.decimal
  return String(pct ?? "").replace(".", mark) + "%"
}

/** Kuupäev: "31.12.2026". */
export function adminDate(s: string | number | Date | null | undefined): string {
  if (s == null) return ""
  try {
    return new Date(s).toLocaleDateString(intl())
  } catch {
    return String(s)
  }
}

/** Kuupäev+kellaaeg lühike: "31.12.26 14:05". */
export function adminDateTime(s: string | number | Date | null | undefined): string {
  if (s == null) return ""
  try {
    return new Date(s).toLocaleString(intl(), { dateStyle: "short", timeStyle: "short" })
  } catch {
    return String(s)
  }
}

/** Kuupäev+kellaaeg täis (vaikevorming): "31.12.2026, 14:05:33". */
export function adminDateTimeFull(s: string | number | Date | null | undefined): string {
  if (s == null) return ""
  try {
    return new Date(s).toLocaleString(intl())
  } catch {
    return String(s)
  }
}
