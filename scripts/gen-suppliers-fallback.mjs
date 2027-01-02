#!/usr/bin/env node
/**
 * gen-suppliers-fallback.mjs — genereerib `backend/src/data/suppliers.generated.yaml`
 * AINSAST allikast `config/suppliers.yaml` (HARD RULE #5: üks allikas, mitte käsitsi-peegel).
 *
 * MIKS: medusa-konteineri build-kontekst on `./backend` → root-i `config/suppliers.yaml` EI jõua
 * konteinerisse. Tagajärg (tõestatud 2026-12-24): `supplier-info.ts#loadSuppliers()` ei leidnud faili
 * → tarnija NIMI = null kõigis konteineri-kutsetes (xl-order-enrich, xl-product-lookup,
 * order-cost-snapshot). Nüüd: yaml → generated yaml (build-konteksti sees, `src/data/`), mis COPY'tub
 * konteinerisse `/app/src/data/`. `loadSuppliers()` loeb seda (root-yaml puudu konteineris).
 * Deploy regenereerib iga kord (coolify-deploy.sh) → ei saa triivida. Guard: `--check` → diff → FAIL (smoke).
 *
 * ⚠️ VORMING = YAML, MITTE JSON: `medusa build` KOPEERIB `.yaml` assetid `.medusa/server/src/`-i,
 * AGA VISKAB ÄRA `.json` (tõestatud 2026-12-23). Seetõttu generated fail on `.yaml` (sama nagu pricing).
 *
 * Väljund = MINIMAALNE projektsioon, mida konteineri-kood vajab:
 *   `{ version, suppliers: { <slug>: { name, source_vat_rate, discount_value } } }`.
 * `getSupplierInfo` loeb `suppliers[slug].name`; `getSupplierPricing` loeb `source_vat_rate` +
 * `discount_value` (feed-cost.ts kasutab tellimuse-hetke feed-hinnast cost_net arvutuseks — Tarmo
 * 2026-12-24). source_vat_rate + discount_value MERGE'itakse `defaults`-iga (puuduv tarnijal → default).
 * Muud väljad (field_map, feed_format, discount_model…) kuuluvad HOSTI kulu-mootorisse
 * (cost-engine.mjs, loeb elavat yaml-i) → neid EI dubleerita. Lisaväli konteinerile → laienda SIIN.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import yaml from "js-yaml"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const SRC = resolve(ROOT, "config/suppliers.yaml")
const OUT = resolve(ROOT, "backend/src/data/suppliers.generated.yaml")

function build() {
  const doc = yaml.load(readFileSync(SRC, "utf8")) || {}
  const version = doc.version != null ? String(doc.version) : "unknown"
  const src = doc.suppliers && typeof doc.suppliers === "object" ? doc.suppliers : {}
  const defaults = doc.defaults && typeof doc.defaults === "object" ? doc.defaults : {}
  // source_vat_rate + discount_value MERGE'itakse defaults-iga (tarnijal puudu → default).
  const numOr = (v, d) => (typeof v === "number" && isFinite(v) ? v : d)
  const defSourceVat = numOr(defaults.source_vat_rate, 0)
  const defDiscount = numOr(defaults.discount_value, 0)
  const defFulfillment = defaults.fulfillment_model != null ? String(defaults.fulfillment_model) : "dropship"
  const defShipping = defaults.shipping_model != null ? String(defaults.shipping_model) : "per_order"
  const defReverseCharge = defaults.reverse_charge === true
  // numOrNull: arv (≥0) või null (FAIL-SAFE — tarnekulu hinnang puudub → ei oleta).
  const numOrNull = (v, d) => {
    if (typeof v === "number" && isFinite(v) && v >= 0) return v
    if (typeof d === "number" && isFinite(d) && d >= 0) return d
    return null
  }
  const defShippingEst = numOrNull(defaults.shipping_per_order_net_eur, null)
  const strOrNull = (v) => (v == null || v === "" ? null : String(v))
  const suppliers = {}
  for (const [slug, cfg] of Object.entries(src)) {
    if (cfg && typeof cfg === "object" && cfg.name != null) {
      suppliers[slug] = {
        name: String(cfg.name),
        active: cfg.active !== false,
        source_vat_rate: numOr(cfg.source_vat_rate, defSourceVat),
        discount_value: numOr(cfg.discount_value, defDiscount),
        // Moodul 0/6: täitmis-profiil (getSupplierFulfillment loeb konteineris).
        fulfillment_model: cfg.fulfillment_model != null ? String(cfg.fulfillment_model) : defFulfillment,
        shipping_model: cfg.shipping_model != null ? String(cfg.shipping_model) : defShipping,
        default_location: strOrNull(cfg.default_location != null ? cfg.default_location : defaults.default_location),
        return_url_template: strOrNull(cfg.return_url_template),
        // Moodul 3: ostuarve KM-profiil (getSupplierTax loeb konteineris).
        vat_id: strOrNull(cfg.vat_id != null ? cfg.vat_id : defaults.vat_id),
        reverse_charge: cfg.reverse_charge != null ? cfg.reverse_charge === true : defReverseCharge,
        // Tarnetasu hinnang (Tarmo 2027-01-02): getSupplierShippingEstimate loeb konteineris.
        shipping_per_order_net_eur: numOrNull(cfg.shipping_per_order_net_eur, defShippingEst),
      }
    }
  }
  if (!Object.keys(suppliers).length) {
    throw new Error("[gen-suppliers-fallback] vigane yaml: 0 tarnijat nimega")
  }
  const header =
    "# GENEREERITUD — ÄRA MUUDA KÄSITSI. Allikas: config/suppliers.yaml\n" +
    "# Regen: node scripts/gen-suppliers-fallback.mjs  ·  Guard: --check (smoke)\n"
  // Stabiilne võtmejärjekord → deterministlik (ei committa müra iga deploy).
  return header + yaml.dump({ version, suppliers }, { sortKeys: true, lineWidth: -1 })
}

const next = build()
const isCheck = process.argv.includes("--check")

if (isCheck) {
  let cur = ""
  try {
    cur = readFileSync(OUT, "utf8")
  } catch {
    /* puudub */
  }
  if (cur !== next) {
    console.error("❌ suppliers.generated.yaml EI ole sünkroonis config/suppliers.yaml-iga.")
    console.error("   Jooksuta: node scripts/gen-suppliers-fallback.mjs")
    process.exit(1)
  }
  console.log("✅ suppliers.generated.yaml sünkroonis yaml-iga.")
} else {
  writeFileSync(OUT, next)
  const n = Object.keys((yaml.load(next) || {}).suppliers || {}).length
  console.log(`✅ kirjutatud ${OUT} (${n} tarnijat)`)
}
