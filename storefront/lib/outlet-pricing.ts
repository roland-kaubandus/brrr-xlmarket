/**
 * Outlet-kuulutuse HINNA SSoT (storefront pool).
 *
 * HARD RULE #5: üks hinna-loogika, kutsuvad nii UI-eeltäide kui backend-validatsioon.
 *   Backend-twin: backend/src/lib/outlet-pricing.ts (sama valem; bundle-piir → dubleeritud).
 * HARD RULE #14: KM-määr tuleb SITE/RIIK-profiilist (shopVatRate()), MITTE keelest ega kõvasti 0.24.
 *
 * Tarmo otsused 2026-12-29:
 *  - Seisundi % (15/30/40) = AINULT soovitus eeltäiteks; admin määrab lõpphinna vabalt, ALAMPIIRI POLE.
 *  - Lõpphind < meie ostuhind (cost_net) → KOLLANE HOIATUS (info, MITTE keeld).
 *  - PARTII: tulu + ostuhind jaotatakse allika-ühikutele proportsionaalselt algse hinnaga.
 */
import { OUTLET_CONDITIONS, type OutletConditionCode } from "./return-taxonomy"
import { shopVatRate } from "./site-profile"
import { defaultLocale } from "./i18n"

/** Soovitus-% seisundi järgi (eeltäiteks; admin muudab vabalt). */
export function suggestDiscountPct(condition: OutletConditionCode | string | null | undefined): number {
  return OUTLET_CONDITIONS.find((c) => c.code === condition)?.suggest_discount_pct ?? 0
}

/**
 * Soovitushind (eeltäide): algne BRUTO × (1 − %/100), ümardatud lähima euroni.
 * Admin muudab vabalt — see on AINULT eeltäide, mitte piir.
 */
export function suggestOutletPriceCents(
  originalGrossCents: number,
  condition: OutletConditionCode | string | null | undefined,
): number {
  const pct = suggestDiscountPct(condition)
  const raw = Math.max(0, originalGrossCents) * (1 - pct / 100)
  return Math.max(0, Math.round(raw / 100) * 100) // lähim euro
}

/**
 * Alla-kulu-hoiatus (KOLLANE, info — MITTE keeld).
 * listingGross on BRUTO (KM sees, tax-inclusive region); teisenda netoks ja võrdle cost_net-iga.
 */
export function isBelowCost(
  listingGrossCents: number,
  costNetCents: number,
  // locale säilib signatuuris kutsujate-ühilduvuse jaoks, AGA KM-määra EI võeta enam keelest
  // (HARD RULE #14 — KM tuleb RIIGIST/site-profiilist, mitte locale'ist).
  _locale: string = defaultLocale,
): boolean {
  if (!costNetCents || costNetCents <= 0) return false // kulu teadmata → ei hoiata
  const rate = shopVatRate()
  const listingNet = listingGrossCents / (1 + rate)
  return listingNet < costNetCents
}

/**
 * Proportsionaalne jaotus (PARTII aruanne): jaga totalCents kaaludega võrdeliselt,
 * summa jääb TÄPSELT totalCents (largest-remainder, 0 ümardus-triiv).
 * Kasutus: partii edasimüügitulu + ostuhind lähte-ühikutele (kaal = ühiku algne bruto).
 */
export function allocateProportional(totalCents: number, weights: number[]): number[] {
  const n = weights.length
  if (n === 0) return []
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum <= 0) {
    // kõik kaalud 0/puudu → jaga võrdselt (jääk esimestele)
    const base = Math.floor(totalCents / n)
    const out = Array(n).fill(base)
    const rem = totalCents - base * n
    for (let i = 0; i < rem; i++) out[i] += 1
    return out
  }
  const exact = weights.map((w) => (totalCents * Math.max(0, w)) / sum)
  const out = exact.map((x) => Math.floor(x))
  const used = out.reduce((a, b) => a + b, 0)
  const rem = totalCents - used
  const order = exact
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac)
  for (let k = 0; k < rem; k++) out[order[k % n].i] += 1
  return out
}
