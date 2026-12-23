/**
 * backend/src/lib/pricing-invert.ts — B.4: KULU + MARGINAALI TULETUS kuvamiseks.
 *
 * TAUST: kulu (cost_net) ega MAP EI OLE tootel püsivalt salvestatud (audit 2026-12-19).
 * Autoriteetne marginaal on AINULT `price_history.margin` real, mille `pipeline-reprice.mjs`
 * kirjutas — praegu ~14% kataloogist (ülejäänu viimane rida = seed-backup, margin NULL).
 *
 * See moodul tuletab kulu+marginaali MÜÜGIHINNAST, kui salvestatud marginaal puudub:
 *   retail_gross (salvestatud) → retail_net = gross / (1 + sell_vat)
 *   cost_net × markup(cost_net) = retail_net   (markup = astmeline, cost_net peal)
 * Pöördarvutus: iga aste → kandidaat-kulu = retail_net / markup; kehtiv kui kandidaat
 * langeb selle astme vahemikku [cost_min, cost_max). Astme-piiril (markup langeb) võib
 * kehtida KAKS astet (nt 37.66×1.40 = 41.19×1.28 = 52.73) → KAHEMÕTTELINE → EI oleta.
 *
 * SSoT: config/pricing-rules.yaml (astmed + sell_vat). Fail puudu konteineris → fail-safe
 * fallback (praeguste astmetega) + console.warn. HARD RULE #14: uus aste = YAML-muudatus.
 */
import { readFileSync } from "fs"
import { resolve } from "path"
import yaml from "js-yaml"

export type MarginSource = "stored" | "derived" | "ambiguous" | "unknown"

export interface CostMargin {
  cost_net: number | null // EUR, netokulu (ilma KM-ta)
  markup: number | null
  margin: number | null // 0..1
  source: MarginSource
}

interface Tier {
  markup: number
  cost_min: number
  cost_max: number // Infinity kui ülemine puudub
}

interface Rules {
  sell_vat_rate: number
  default_markup: number
  tiers: Tier[]
  version: string
}

// Fail-safe fallback — PEAB kokku langema config/pricing-rules.yaml-iga (SSoT).
// Kasutatakse AINULT kui YAML-faili ei leita (konteineri path-lünk) — + console.warn.
const FALLBACK: Rules = {
  sell_vat_rate: 0.24,
  default_markup: 1.15,
  version: "fallback",
  tiers: [
    { markup: 1.6, cost_min: 0, cost_max: 15 },
    { markup: 1.4, cost_min: 15, cost_max: 40 },
    { markup: 1.28, cost_min: 40, cost_max: 100 },
    { markup: 1.15, cost_min: 100, cost_max: 300 },
    { markup: 1.15, cost_min: 300, cost_max: 800 },
    { markup: 1.15, cost_min: 800, cost_max: Infinity },
  ],
}

let _cached: Rules | null = null

function loadRules(): Rules {
  if (_cached) return _cached
  const candidates = [
    process.env.PRICING_RULES_PATH,
    resolve(process.cwd(), "config/pricing-rules.yaml"),
    resolve(process.cwd(), "../config/pricing-rules.yaml"),
    "/app/config/pricing-rules.yaml",
  ].filter(Boolean) as string[]

  for (const p of candidates) {
    try {
      const doc = (yaml.load(readFileSync(p, "utf8")) || {}) as Record<string, any>
      const sell_vat_rate = Number(doc.sell_vat_rate) || 0
      const default_markup = Number(doc.default_markup) || 1
      const version = doc.version != null ? String(doc.version) : "unknown"
      const tiers: Tier[] = (doc.rules || [])
        .filter((r: any) => r && r.enabled && r.markup != null && r.when && r.when.cost_min != null)
        .map((r: any) => ({
          markup: Number(r.markup),
          cost_min: Number(r.when.cost_min),
          cost_max: r.when.cost_max != null ? Number(r.when.cost_max) : Infinity,
        }))
        .sort((a: Tier, b: Tier) => a.cost_min - b.cost_min)
      if (tiers.length && sell_vat_rate > 0) {
        _cached = { sell_vat_rate, default_markup, tiers, version }
        return _cached
      }
    } catch {
      // proovi järgmist kandidaati
    }
  }
  console.warn(
    "[pricing-invert] config/pricing-rules.yaml ei leitud üheltki teelt → fail-safe fallback (astmed võivad triivida; lisa Dockerfile COPY)"
  )
  _cached = FALLBACK
  return _cached
}

/**
 * Tuleta kulu + marginaal müügihinnast (bruto, sentides) + valikuliselt salvestatud marginaalist.
 * Salvestatud marginaal (price_history.margin) ON autoriteetne → eelistatakse alati.
 */
export function deriveCostMargin(grossCents: number | null | undefined, storedMargin?: number | null): CostMargin {
  if (grossCents == null || !(grossCents > 0)) {
    return { cost_net: null, markup: null, margin: null, source: "unknown" }
  }
  const { sell_vat_rate, default_markup, tiers } = loadRules()
  const retailGross = grossCents / 100
  const retailNet = retailGross / (1 + sell_vat_rate)

  // 1) Salvestatud marginaal = autoriteetne.
  if (storedMargin != null && storedMargin > 0 && storedMargin < 1) {
    const markup = 1 / (1 - storedMargin)
    return {
      cost_net: round2(retailNet / markup),
      markup: round4(markup),
      margin: round4(storedMargin),
      source: "stored",
    }
  }

  // 2) Pöördarvutus astmetest. Kogu KÕIK kehtivad astmed (kandidaat-kulu vahemikus).
  const valid: { markup: number; cost: number }[] = []
  for (const t of tiers) {
    const cost = retailNet / t.markup
    if (cost >= t.cost_min && cost < t.cost_max) valid.push({ markup: t.markup, cost })
  }
  // Ükski aste ei sobi → default_markup (nt tühjad astmed).
  if (valid.length === 0) {
    const markup = default_markup
    return {
      cost_net: round2(retailNet / markup),
      markup: round4(markup),
      margin: round4(1 - 1 / markup),
      source: "derived",
    }
  }
  const distinctMarkups = new Set(valid.map((v) => v.markup))
  if (distinctMarkups.size > 1) {
    // Mitu ERI markup'i → sama müügihind kahest kulust → ei saa üheselt taastada.
    return { cost_net: null, markup: null, margin: null, source: "ambiguous" }
  }
  const { markup, cost } = valid[0]
  return {
    cost_net: round2(cost),
    markup: round4(markup),
    margin: round4(1 - 1 / markup),
    source: "derived",
  }
}

/** config/pricing-rules.yaml `version` (snapshot'i jäädvustab, et hilisem astme-muutus oleks jälgitav). */
export function pricingRulesVersion(): string {
  return loadRules().version
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}
function round4(n: number): number {
  return Math.round(n * 10000) / 10000
}
