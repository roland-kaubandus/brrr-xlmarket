#!/usr/bin/env node
/**
 * gen-fulfillment-fallback.mjs — genereerib `backend/src/data/fulfillment.generated.yaml`
 * AINSAST allikast `config/fulfillment.yaml` (HARD RULE #5: üks allikas, mitte käsitsi-peegel).
 *
 * MIKS: medusa-konteineri build-kontekst = `./backend` → root-i `config/fulfillment.yaml` EI jõua
 * konteinerisse (sama muster kui suppliers.yaml). `fulfillment-config.ts#loadFulfillmentConfig()`
 * loeb konteineris seda generated yaml-i. Deploy regenereerib iga kord → ei triivi. Guard: `--check`.
 *
 * VORMING = YAML (medusa build viskab .json ära, säilitab .yaml — vt gen-suppliers-fallback.mjs).
 */
import { readFileSync, writeFileSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import yaml from "js-yaml"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const SRC = resolve(ROOT, "config/fulfillment.yaml")
const OUT = resolve(ROOT, "backend/src/data/fulfillment.generated.yaml")

function build() {
  const doc = yaml.load(readFileSync(SRC, "utf8")) || {}
  const version = doc.version != null ? String(doc.version) : "unknown"
  const src = doc.methods && typeof doc.methods === "object" ? doc.methods : {}
  const methods = {}
  for (const [key, cfg] of Object.entries(src)) {
    if (cfg && typeof cfg === "object" && cfg.mode != null) {
      methods[key] = {
        label_et: String(cfg.label_et || key),
        mode: String(cfg.mode),
        carrier: String(cfg.carrier || "manual"),
        fulfillment_models: Array.isArray(cfg.fulfillment_models)
          ? cfg.fulfillment_models.map((m) => String(m))
          : [],
        requires: {
          phone: cfg.requires?.phone === true,
          address_full: cfg.requires?.address_full === true,
        },
        needs_parcel_terminal: cfg.needs_parcel_terminal === true,
        option_key: String(cfg.option_key || key),
        medusa_option_names: Array.isArray(cfg.medusa_option_names)
          ? cfg.medusa_option_names.map((n) => String(n))
          : [],
        active: cfg.active !== false,
      }
    }
  }
  if (!Object.keys(methods).length) {
    throw new Error("[gen-fulfillment-fallback] vigane yaml: 0 tarneviisi")
  }
  // Oma-lao tarnehind KUVA-only placeholder (2d) — kanna top-level väli konteinerisse.
  const phRaw = Number(doc.own_warehouse_placeholder_shipping_cents)
  const own_warehouse_placeholder_shipping_cents =
    Number.isFinite(phRaw) && phRaw >= 0 ? Math.round(phRaw) : null
  const header =
    "# GENEREERITUD — ÄRA MUUDA KÄSITSI. Allikas: config/fulfillment.yaml\n" +
    "# Regen: node scripts/gen-fulfillment-fallback.mjs  ·  Guard: --check (smoke)\n"
  return (
    header +
    yaml.dump(
      { version, own_warehouse_placeholder_shipping_cents, methods },
      { sortKeys: true, lineWidth: -1 }
    )
  )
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
    console.error("❌ fulfillment.generated.yaml EI ole sünkroonis config/fulfillment.yaml-iga.")
    console.error("   Jooksuta: node scripts/gen-fulfillment-fallback.mjs")
    process.exit(1)
  }
  console.log("✅ fulfillment.generated.yaml sünkroonis yaml-iga.")
} else {
  writeFileSync(OUT, next)
  const n = Object.keys((yaml.load(next) || {}).methods || {}).length
  console.log(`✅ kirjutatud ${OUT} (${n} tarneviisi)`)
}
