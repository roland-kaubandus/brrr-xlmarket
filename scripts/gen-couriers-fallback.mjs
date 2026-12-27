#!/usr/bin/env node
/**
 * gen-couriers-fallback.mjs — genereerib `backend/src/data/couriers.generated.yaml`
 * AINSAST allikast `config/couriers.yaml` (HARD RULE #5: üks allikas, mitte käsitsi-peegel).
 *
 * MIKS: medusa-konteineri build-kontekst = `./backend` → root-i `config/couriers.yaml` EI jõua
 * konteinerisse (sama muster kui suppliers/fulfillment). `couriers.ts#loadCouriers()` loeb
 * konteineris seda generated yaml-i. Deploy regenereerib iga kord → ei triivi. Guard: `--check`.
 *
 * VORMING = YAML (medusa build viskab .json ära, säilitab .yaml — vt gen-suppliers-fallback.mjs).
 */
import { readFileSync, writeFileSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import yaml from "js-yaml"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const SRC = resolve(ROOT, "config/couriers.yaml")
const OUT = resolve(ROOT, "backend/src/data/couriers.generated.yaml")

function build() {
  const doc = yaml.load(readFileSync(SRC, "utf8")) || {}
  const version = doc.version != null ? String(doc.version) : "unknown"
  const src = Array.isArray(doc.couriers) ? doc.couriers : []
  const couriers = []
  for (const c of src) {
    if (!c || typeof c !== "object" || !c.slug) continue
    couriers.push({
      slug: String(c.slug),
      name: String(c.name || c.slug),
      url_template: c.url_template != null ? String(c.url_template) : null,
      confirmed: c.confirmed === true,
    })
  }
  // Universaalne varulink (fallback_tracking) kantakse samuti üle — konteiner loeb generated-ist.
  const ft = doc.fallback_tracking && typeof doc.fallback_tracking === "object" ? doc.fallback_tracking : null
  const fallback_tracking = ft && ft.url_template
    ? { name: String(ft.name || "fallback"), url_template: String(ft.url_template) }
    : null
  return { version, fallback_tracking, couriers }
}

const out = build()
const header =
  "# AUTO-GENEREERITUD config/couriers.yaml-ist (gen-couriers-fallback.mjs). ÄRA muuda käsitsi.\n" +
  "# Allikas = config/couriers.yaml (SSoT). Deploy regenereerib.\n"
const yamlStr = header + yaml.dump(out, { lineWidth: 120 })

if (process.argv.includes("--check")) {
  const current = (() => {
    try {
      return readFileSync(OUT, "utf8")
    } catch {
      return null
    }
  })()
  if (current !== yamlStr) {
    console.error("❌ couriers.generated.yaml EI ole sünkroonis config/couriers.yaml-iga. Jooksuta gen-couriers-fallback.mjs.")
    process.exit(1)
  }
  console.log("✅ couriers.generated.yaml sünkroonis.")
  process.exit(0)
}

writeFileSync(OUT, yamlStr, "utf8")
console.log(`✅ ${OUT} (${out.couriers.length} kullerit)`)
