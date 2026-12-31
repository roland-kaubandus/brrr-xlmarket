/**
 * cost-estimate.ts — HINNANGULINE cost_net müügihinnast (lao-vaate väärtus, RMA F2).
 *
 * MIKS PÖÖRDTEISENDUS: cost_net EI ole kuskil püsivalt salvestatud (tuletatakse feed-MAP-ist
 *   import-ajal, `scripts/lib/pricing-engine.mjs` computeRetail). Order_line_item salvestab AINULT
 *   `unit_price` = müügihind (KM sees, tax-inclusive region). Lao-vaade näitab "palju MEIE raha on
 *   ootel-kaubas kinni" (Tarmo valik 2026-12-23) → vaja cost_net. Pöördteisendame müügihinnast.
 *
 *   gross → retail_net = gross / (1 + sell_vat)  → cost_net = retail_net / markup
 *   Markup on ASTMELINE cost_net peal (mitte-tsirkulaarne band). Pöördteisendusel proovime iga astet:
 *   kehtiv aste = see, mille markup annab cost_net, mis langeb selle astme [lo,hi) vahemikku.
 *   Markup kahaneb cost_net kasvades → täpselt üks aste sobib (monotoonne).
 *
 * ⚠️ HINNANG, MITTE TÄPNE: kuvatakse UI-s "≈". Kui hinna-astmed on vahepeal muutunud (Tarmo
 *   äriotsus), peegeldab vana tellimuse unit_price vanu astmeid → hinnang võib paari % eksida.
 *   >300 € läve-hoiatuse ja lao-ülevaate jaoks piisav.
 *
 * HARD RULE #5 / #14: astmed + KM peegeldavad `config/pricing-rules.yaml` SSoT-i. Hard bundle-piir
 *   (backend-konteiner ei impordi scripts/lib .mjs + yaml-i) → väärtused dubleeritud siin MINIMAALSELT.
 *   Kui pricing-rules.yaml astmed/sell_vat_rate muutuvad → uuenda SIIS KA siin (ainus kattuv osa).
 *   Astmed seisuga config/pricing-rules.yaml v1 (2026-07-22, kõik enabled:true).
 */

import { shopVatRate } from "./site-profile.js"

/** KM-määr aktiivse site profiilist (HARD RULE #14 — KM RIIGIST, mitte hardcode 0.24). */
const SELL_VAT_RATE = shopVatRate()

/** config/pricing-rules.yaml: default_markup (ükski aste ei sobi → see) */
const DEFAULT_MARKUP = 1.15

/** config/pricing-rules.yaml rules (cost_net band → markup). lo kaasa arvatud, hi välja. */
const MARKUP_TIERS: ReadonlyArray<{ lo: number; hi: number; markup: number }> = [
  { lo: 0, hi: 15, markup: 1.6 },
  { lo: 15, hi: 40, markup: 1.4 },
  { lo: 40, hi: 100, markup: 1.28 },
  // 100+ → DEFAULT_MARKUP (1.15)
]

/**
 * Pöördteisenda müügihind (KM sees, sentides) → hinnanguline cost_net sentides.
 * @param grossCents unit_price sentides (tax-inclusive). ≤0 / mittearv → 0.
 */
export function deriveCostNetCents(grossCents: number): number {
  if (!Number.isFinite(grossCents) || grossCents <= 0) return 0
  const retailNetEur = grossCents / 100 / (1 + SELL_VAT_RATE)
  // Proovi iga astet: kehtiv kui retailNet/markup langeb astme vahemikku.
  for (const t of MARKUP_TIERS) {
    const cand = retailNetEur / t.markup
    if (cand >= t.lo && cand < t.hi) return Math.round(cand * 100)
  }
  // Ükski aste ei sobinud → default markup (kõrge cost, 100 €+).
  return Math.round((retailNetEur / DEFAULT_MARKUP) * 100)
}
