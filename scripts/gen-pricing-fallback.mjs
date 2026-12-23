#!/usr/bin/env node
/**
 * gen-pricing-fallback.mjs — genereerib `backend/src/data/pricing-rules.generated.json`
 * AINSAST allikast `config/pricing-rules.yaml` (HARD RULE #5: üks allikas, mitte käsitsi-peegel).
 *
 * MIKS: medusa-konteineri build-kontekst on `./backend` → root-i `config/pricing-rules.yaml`
 * EI jõua konteinerisse. Varem oli `pricing-invert.ts`-is käsitsi-FALLBACK (teine tõeallikas →
 * triivi-oht). Nüüd: yaml → generated JSON (build-konteksti sees, `src/data/`), mis COPY'tub
 * konteinerisse `/app/src/data/`. `pricing-invert.ts#loadRules()` loeb seda (yaml puudu konteineris).
 * Deploy regenereerib iga kord (coolify-deploy.sh) → ei saa triivida. Guard: `--check` → diff → FAIL.
 *
 * Väljund-kuju = täpselt see, mida loadRules ootab (normaliseeritud): tiers = enabled reeglid,
 * cost_max null = Infinity (JSON ei hoia Infinity't).
 */
import { readFileSync, writeFileSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import yaml from "js-yaml"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const SRC = resolve(ROOT, "config/pricing-rules.yaml")
const OUT = resolve(ROOT, "backend/src/data/pricing-rules.generated.json")

function build() {
  const doc = yaml.load(readFileSync(SRC, "utf8")) || {}
  const sell_vat_rate = Number(doc.sell_vat_rate)
  const default_markup = Number(doc.default_markup) || 1
  const version = doc.version != null ? String(doc.version) : "unknown"
  const tiers = (doc.rules || [])
    .filter((r) => r && r.enabled && r.markup != null && r.when && r.when.cost_min != null)
    .map((r) => ({
      markup: Number(r.markup),
      cost_min: Number(r.when.cost_min),
      cost_max: r.when.cost_max != null ? Number(r.when.cost_max) : null, // null = Infinity
    }))
    .sort((a, b) => a.cost_min - b.cost_min)

  if (!(sell_vat_rate > 0) || !tiers.length) {
    throw new Error(`[gen-pricing-fallback] vigane yaml: sell_vat_rate=${sell_vat_rate} tiers=${tiers.length}`)
  }
  // Stabiilne võtmejärjekord → deterministlik (ei committa müra iga deploy).
  return JSON.stringify({ sell_vat_rate, default_markup, version, tiers }, null, 2) + "\n"
}

const next = build()
const isCheck = process.argv.includes("--check")

if (isCheck) {
  let cur = ""
  try { cur = readFileSync(OUT, "utf8") } catch { /* puudub */ }
  if (cur !== next) {
    console.error("❌ pricing-rules.generated.json EI ole sünkroonis config/pricing-rules.yaml-iga.")
    console.error("   Jooksuta: node scripts/gen-pricing-fallback.mjs")
    process.exit(1)
  }
  console.log("✅ pricing-rules.generated.json sünkroonis yaml-iga.")
} else {
  writeFileSync(OUT, next)
  console.log(`✅ kirjutatud ${OUT} (version=${JSON.parse(next).version})`)
}
