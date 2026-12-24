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
 * Väljund = MINIMAALNE projektsioon, mida konteineri-kood vajab: `{ version, suppliers: { <slug>: { name } } }`.
 * `getSupplierInfo` loeb AINULT `suppliers[slug].name`. Muud väljad (field_map, source_vat_rate, discount…)
 * kuuluvad HOSTI hinnastamis-/kulu-mootorisse (cost-engine.mjs, jookseb hostil, loeb elavat yaml-i) → neid
 * EI dubleerita konteinerisse. Kui konteiner-kood kunagi vajab lisavälja → laienda SIIN (üks koht).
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
  const suppliers = {}
  for (const [slug, cfg] of Object.entries(src)) {
    if (cfg && typeof cfg === "object" && cfg.name != null) {
      suppliers[slug] = { name: String(cfg.name) }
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
