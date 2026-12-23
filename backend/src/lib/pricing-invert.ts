/**
 * backend/src/lib/pricing-invert.ts — B.4: KULU + MARGINAALI TULETUS kuvamiseks.
 *
 * TAUST: kulu (cost_net) ega MAP EI OLE tootel püsivalt salvestatud (audit 2026-12-19).
 * Autoriteetne marginaal on AINULT `price_history.margin` real, mille `pipeline-reprice.mjs`
 * kirjutas — ~80% kataloogist (kontrollitud 2026-12-23: 16314/20247 variandil margin>0).
 * Toore feed-hinna (MAP/cost_net) EI salvestata variandile → cost tuletatakse marginaalist
 * (olemas → täpne) või müügihinnast (puudu → hinnanguline ≈).
 *
 * See moodul tuletab kulu+marginaali MÜÜGIHINNAST, kui salvestatud marginaal puudub:
 *   retail_gross (salvestatud) → retail_net = gross / (1 + sell_vat)
 *   cost_net × markup(cost_net) = retail_net   (markup = astmeline, cost_net peal)
 * Pöördarvutus: iga aste → kandidaat-kulu = retail_net / markup; kehtiv kui kandidaat
 * langeb selle astme vahemikku [cost_min, cost_max). Astme-piiril (markup langeb) võib
 * kehtida KAKS astet (nt 37.66×1.40 = 41.19×1.28 = 52.73) → KAHEMÕTTELINE → EI oleta.
 *
 * SSoT: config/pricing-rules.yaml (astmed + sell_vat) — ÜKS allikas (HARD RULE #5).
 * Medusa-konteineri build-kontekst on `./backend` → root-yaml EI jõua konteinerisse. Varasem
 * käsitsi-FALLBACK oli TEINE tõeallikas (triivi-oht). Nüüd: `scripts/gen-pricing-fallback.mjs`
 * genereerib yaml-ist `src/data/pricing-rules.generated.yaml` (build-konteksti sees → COPY'tub
 * konteinerisse `/app/src/data/`). loadRules: (1) elav root-yaml (host), (2) generated yaml
 * (konteiner) — MÕLEMAD jälgivad SAMA yaml-i. Deploy regen + `--check` guard hoiab sünkroonis.
 * ⚠️ Generated fail on `.yaml` MITTE `.json`: `medusa build` säilitab `.yaml` assetid src-is,
 * aga viskab `.json` ära (tõestatud 2026-12-23). HARD RULE #14: uus aste = AINULT YAML-muudatus (+ regen).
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

// EMERGENCY — kasutatakse AINULT kui EI elav yaml EGA generated JSON ole loetav (ei tohi juhtuda;
// generated JSON on git-is + COPY'tud). version="EMERGENCY" → nähtavalt degradeerunud, mitte vaikne
// teine allikas. Numbrid = praeguse yaml v1 peegel, puhtalt krahhi-vältimiseks.
const EMERGENCY: Rules = {
  sell_vat_rate: 0.24,
  default_markup: 1.15,
  version: "EMERGENCY",
  tiers: [
    { markup: 1.6, cost_min: 0, cost_max: 15 },
    { markup: 1.4, cost_min: 15, cost_max: 40 },
    { markup: 1.28, cost_min: 40, cost_max: 100 },
    { markup: 1.15, cost_min: 100, cost_max: 300 },
    { markup: 1.15, cost_min: 300, cost_max: 800 },
    { markup: 1.15, cost_min: 800, cost_max: Infinity },
  ],
}

/** Normaliseeri yaml `doc` → Rules (või null kui vigane). */
function rulesFromYamlDoc(doc: Record<string, any>): Rules | null {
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
  return tiers.length && sell_vat_rate > 0 ? { sell_vat_rate, default_markup, tiers, version } : null
}

/**
 * Loe generated YAML (yaml-ist tuletatud, konteineri-teedel). cost_max null → Infinity.
 * VORMING = YAML, MITTE JSON: `medusa build` viskab `.json` assetid src-ist ära, aga säilitab `.yaml`
 * (tõestatud 2026-12-23: konteineris /app/src = 0 json). Seetõttu generated fail on `.yaml`.
 */
function loadGenerated(): Rules | null {
  const candidates = [
    resolve(process.cwd(), "src/data/pricing-rules.generated.yaml"), // konteiner: /app/src/data/
    resolve(process.cwd(), "backend/src/data/pricing-rules.generated.yaml"), // host repo-juur
    "/app/src/data/pricing-rules.generated.yaml",
  ]
  for (const p of candidates) {
    try {
      const j = (yaml.load(readFileSync(p, "utf8")) || {}) as Record<string, any>
      const sell_vat_rate = Number(j.sell_vat_rate) || 0
      const default_markup = Number(j.default_markup) || 1
      const version = j.version != null ? String(j.version) : "unknown"
      const tiers: Tier[] = (j.tiers || []).map((t: any) => ({
        markup: Number(t.markup),
        cost_min: Number(t.cost_min),
        cost_max: t.cost_max != null ? Number(t.cost_max) : Infinity,
      }))
      if (tiers.length && sell_vat_rate > 0) return { sell_vat_rate, default_markup, tiers, version }
    } catch {
      // proovi järgmist
    }
  }
  return null
}

let _cached: Rules | null = null

function loadRules(): Rules {
  if (_cached) return _cached
  // (1) Elav root-yaml (host: hosti-skriptid + dev). Host-muudatus jõustub ilma regen'ita.
  const yamlPaths = [
    process.env.PRICING_RULES_PATH,
    resolve(process.cwd(), "config/pricing-rules.yaml"),
    resolve(process.cwd(), "../config/pricing-rules.yaml"),
    "/app/config/pricing-rules.yaml",
  ].filter(Boolean) as string[]
  for (const p of yamlPaths) {
    try {
      const r = rulesFromYamlDoc((yaml.load(readFileSync(p, "utf8")) || {}) as Record<string, any>)
      if (r) return (_cached = r)
    } catch {
      // proovi järgmist
    }
  }
  // (2) Generated yaml (konteiner: yaml-ist tuletatud, SAMA allikas) → version = päris yaml-versioon.
  const gen = loadGenerated()
  if (gen) return (_cached = gen)
  // (3) EMERGENCY — ei tohiks juhtuda (generated yaml git-is + medusa build COPY'tud).
  console.warn("[pricing-invert] EI yaml EGA generated yaml loetav → EMERGENCY fallback (kontrolli build COPY)")
  return (_cached = EMERGENCY)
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
