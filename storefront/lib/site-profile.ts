// site-profile.ts — SITE/RIIK-PROFIIL loader (HARD RULE #14).
//
// SSoT = config/sites/*.json (repo-root); committed koopia = lib/site/sites.generated.json
// (gen-site-profiles.mjs — konteiner EI näe repo-rooti build-ajal). Uus riik = uus profiil-fail
// + rerun generator → 0 koodimuudatust siin.
//
// SITE-profiil = RIIK-telg: KM tuleb RIIGIST (mitte keelest), region, ladu, valuuta.
// Kood loeb shopVatRate()/activeRegionId()/shopCurrency() — EI hardcode 0.24 / 'eur' / region-id.
import profiles from "./site/sites.generated.json"

export interface SiteProfile {
  id: string
  /** Testprofiil (nt es-test) — EI aktiveeru ilma SITE_ALLOW_TEST=1. */
  test?: boolean
  country: string
  languages: string[]
  defaultLocale: string
  regionId: string
  currency: string
  /** KM-reegel RIIGIST (HARD RULE #14). EE: 0.24, reverseChargeEnabled false. */
  vat: { shopCountry: string; rate: number; reverseChargeEnabled: boolean }
  warehouse: { stockLocationId: string; label: string }
  company: { name: string; reg: string; vat: string; address: string; email: string; emailB2b: string; phone: string; domain: string }
  timezone: string
  legalKey: string
}

const DEFAULT_SITE = "ee"
const TABLE = profiles as unknown as Record<string, SiteProfile>

/** Site-profiil id järgi. Tundmatu/puuduv → vaikeprofiil (DEFAULT_SITE). */
export function siteProfile(id?: string): SiteProfile {
  const key = id && TABLE[id] ? id : DEFAULT_SITE
  return TABLE[key]
}

/**
 * Aktiivne site env-ist (NEXT_PUBLIC_SITE_ID, vaikimisi "ee"). Testprofiil (test:true) EI
 * aktiveeru ilma SITE_ALLOW_TEST=1 → es-test ei saa KUNAGI kogemata prod-i/sitemapi sattuda.
 */
export function activeSite(): SiteProfile {
  const p = siteProfile(process.env.NEXT_PUBLIC_SITE_ID)
  if (p.test && process.env.SITE_ALLOW_TEST !== "1") return TABLE[DEFAULT_SITE]
  return p
}

/** KM-määr (0.24) aktiivse site profiilist. Ainus koht, kust kood KM-i saab. */
export function shopVatRate(): number {
  return activeSite().vat.rate
}

/** Valuuta väiketähtedega (nt "eur") — Medusa price currency_code vorm. */
export function shopCurrency(): string {
  return activeSite().currency.toLowerCase()
}

/** Valuuta suurtähtedega (nt "EUR"). */
export function shopCurrencyUpper(): string {
  return activeSite().currency.toUpperCase()
}

/** Aktiivse site region-id (profiil primaarne, env fallback). */
export function activeRegionId(): string {
  return activeSite().regionId || process.env.NEXT_PUBLIC_REGION_ID || ""
}
