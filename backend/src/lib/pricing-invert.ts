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

// EI OLE koodipeeglit (HARD RULE #5 — üks tõeallikas). Astme-numbreid EI dubleerita koodis.
// Allikad = AINULT yaml (elav root-yaml hostil VÕI generated yaml konteineris, mõlemad SAMA
// `config/pricing-rules.yaml`-ist). Kumbki ei loe → loadRules() tagastab null → deriveCostMargin
// annab source:"unknown" + vali log (fail-loud), MITTE vaikselt vale hardcode'itud number.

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
let _warnedNoRules = false

function loadRules(): Rules | null {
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
  // (3) FAIL-LOUD — ei elav yaml EGA generated yaml loetav. EI hardcode'itud fallback'i
  // (koodipeegel = teine tõeallikas, HARD RULE #5). Degradeeru nähtavalt: null → source:"unknown".
  // Ei cache'ita null-i (host-dev: yaml võib ilmuda); log ainult üks kord protsessi kohta (ära spämmi).
  if (!_warnedNoRules) {
    console.error(
      "[pricing-invert] FAIL: ei elav yaml EGA generated yaml loetav → kulu/marginaal = unknown. " +
        "Kontrolli build COPY (backend/src/data/pricing-rules.generated.yaml peab image'is olema).",
    )
    _warnedNoRules = true
  }
  return null
}

/**
 * Tuleta kulu + marginaal müügihinnast (bruto, sentides) + valikuliselt salvestatud marginaalist.
 * Salvestatud marginaal (price_history.margin) ON autoriteetne → eelistatakse alati.
 */
export function deriveCostMargin(grossCents: number | null | undefined, storedMargin?: number | null): CostMargin {
  if (grossCents == null || !(grossCents > 0)) {
    return { cost_net: null, markup: null, margin: null, source: "unknown" }
  }
  const rules = loadRules()
  if (!rules) {
    // Yaml puudub image'ist → nähtav degradatsioon (fail-loud juba loadRules-is), MITTE vale hardcode.
    return { cost_net: null, markup: null, margin: null, source: "unknown" }
  }
  const { sell_vat_rate, default_markup, tiers } = rules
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

/**
 * Arvuta marginaal + markup ETTEANTUD netokulust (cost_net) + müügihinnast (bruto, sentides).
 * Kasutab FEED-põhine kulu-tee (feed-cost.ts): kui meil ON päris ostuhind (feed MAP või arve),
 * marginaal tuletatakse OTSE sellest, mitte astme-pöördarvutusest → täpne (⤓ / ✓).
 * sell_vat_rate SSoT = pricing-rules.yaml (sama allikas mis deriveCostMargin) — ÜKS tõde.
 * Tagastab null, kui reeglid puuduvad (fail-loud) või sisend kehtetu.
 */
export function marginFromCostNet(
  grossCents: number | null | undefined,
  costNet: number | null | undefined,
): { markup: number; margin: number } | null {
  if (grossCents == null || !(grossCents > 0)) return null
  if (costNet == null || !(costNet > 0)) return null
  const rules = loadRules()
  if (!rules) return null
  const retailNet = grossCents / 100 / (1 + rules.sell_vat_rate)
  if (!(retailNet > 0)) return null
  const markup = retailNet / costNet
  return { markup: round4(markup), margin: round4(1 - 1 / markup) }
}

/** config/pricing-rules.yaml `version` (snapshot'i jäädvustab, et hilisem astme-muutus oleks jälgitav). */
export function pricingRulesVersion(): string {
  return loadRules()?.version ?? "unknown"
}

/**
 * Müügi-KM määr config/pricing-rules.yaml:sell_vat_rate SSoT-ist (nt 0.24).
 * yaml/generated puudub → null (fail-loud loadRules-is). EI hardcode'ita (HARD RULE #5/#14).
 * Kasutus: ühendusesisese soetamise "arvestatud KM" raamatupidaja-ekspordis.
 */
export function sellVatRate(): number | null {
  return loadRules()?.sell_vat_rate ?? null
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}
function round4(n: number): number {
  return Math.round(n * 10000) / 10000
}
