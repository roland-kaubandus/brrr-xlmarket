#!/usr/bin/env node
/**
 * scripts/check-markup-loss.mjs — ASTME-MARKUP KAHJUMI-VÄRAV (CI / käsitsi)
 *
 * MIKS (Tarmo 2027-01-02): tarnetasu XL Adminis on kahjumi-väravaga (countLossAtShipping),
 * AGA astme-markupil (config/pricing-rules.yaml) UI veel puudub. Kuni UI puudub, see skript
 * on värav: iga kord kui markup-astmeid muudetakse, jookseb SAMA kahjumi-kontroll.
 *
 * JAGATUD TRANSFORM (HARD RULE #5 — üks transform, kaks kutsujat):
 *   - markup valitakse SAMA tootmis-mootoriga `selectMarkup` (scripts/lib/pricing-engine.mjs),
 *     mida pipeline-reprice kasutab → värava markup-arvutus EI SAA lahkneda päris-hinnastamisest.
 *   - kahjumi-LÄVI (supplier_shipping_net − customer_shipping_net) ja võrdlus on SAMA definitsioon
 *     mis backend/src/lib/supplier-shipping.ts#countLossAtShipping (kanooniline). Siin korratud
 *     ainult sellepärast, et värav peab jooksma standalone (CI-ajal pole elus backend'i) — SQL
 *     on 1:1 getCustomerShippingNetEur + getEffectiveShippingEur koopia; muutes muuda mõlemat.
 *
 * KASUTUS:
 *   node scripts/check-markup-loss.mjs             # kontrolli töö-puu pricing-rules.yaml
 *   node scripts/check-markup-loss.mjs --json      # masinloetav väljund
 *   XL_DB_CONTAINER=db-... node scripts/check-markup-loss.mjs   # konteiner käsitsi
 *
 * EXIT: 0 = kahjumit pole (värav LÄBI) · 1 = mõni toode jääks üksikmüügil kahjumisse (värav KUKUB) · 2 = viga
 */
import { execFileSync } from "child_process"
import { readFileSync } from "fs"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"
import yaml from "js-yaml"
import { loadPricingRules, selectMarkup } from "./lib/pricing-engine.mjs"

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(__dirname, "..")
const JSON_OUT = process.argv.includes("--json")
const EXAMPLE_N = 10
const _cfgIdx = process.argv.indexOf("--config")
const CONFIG_PATH = _cfgIdx > -1 && process.argv[_cfgIdx + 1] ? resolve(process.argv[_cfgIdx + 1]) : resolve(REPO, "config/pricing-rules.yaml")

function resolveDbContainer() {
  if (process.env.XL_DB_CONTAINER) return process.env.XL_DB_CONTAINER
  const out = execFileSync("docker", ["ps", "--format", "{{.Names}}"], { encoding: "utf8" })
  const c = out.split("\n").map((s) => s.trim()).filter((n) => /^db-/.test(n) && !/worker/.test(n))[0]
  if (!c) throw new Error("db-konteinerit ei leitud (määra XL_DB_CONTAINER)")
  return c
}

function psql(db, sql) {
  return execFileSync("docker", ["exec", "-i", db, "psql", "-U", "xlmarket", "-d", "xlmarket", "-tA", "-F", "\t", "-c", sql], {
    encoding: "utf8",
    maxBuffer: 1 << 29,
  })
}

// ── Kahjumi-lävi = supplier_shipping_net − customer_shipping_net (countLossAtShipping kanooniline) ──
function effectiveVevorShippingEur(db) {
  // 1) xl_setting override 'shipping_per_order:vevor' (getEffectiveShippingEur stored)
  try {
    const r = psql(db, "SELECT value_text FROM xl_setting WHERE key='shipping_per_order:vevor'").trim()
    const n = r ? Number(r) : NaN
    if (Number.isFinite(n) && n >= 0) return n
  } catch {
    /* xl_setting puudub → yaml default */
  }
  // 2) yaml default (config/suppliers.yaml vevor.shipping_per_order_net_eur, siis _defaults)
  const doc = yaml.load(readFileSync(resolve(REPO, "config/suppliers.yaml"), "utf8")) || {}
  const sup = (doc.suppliers && doc.suppliers.vevor) || {}
  const def = (doc.suppliers && doc.suppliers._defaults) || doc._defaults || {}
  const v = sup.shipping_per_order_net_eur != null ? sup.shipping_per_order_net_eur : def.shipping_per_order_net_eur
  const n = v != null ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

function customerShippingNetEur(db, vatPct) {
  const div = 1 + vatPct / 100
  try {
    const r = psql(
      db,
      `SELECT sop.amount FROM shipping_option so
         JOIN shipping_option_price_set sops ON sops.shipping_option_id = so.id
         JOIN price sop ON sop.price_set_id = sops.price_set_id AND sop.currency_code = 'eur'
        WHERE lower(so.name) NOT LIKE '%test%'
        ORDER BY sop.amount ASC LIMIT 1`
    ).trim()
    const grossCents = r ? Number(r) : NaN
    if (Number.isFinite(grossCents) && grossCents >= 0) return grossCents / 100 / div
  } catch {
    /* fallback */
  }
  return 4.99 / div
}

function main() {
  const db = resolveDbContainer()
  const cfg = loadPricingRules(CONFIG_PATH)
  const vatPct = Math.round((cfg.sell_vat_rate || 0.24) * 100)

  const shippingEur = effectiveVevorShippingEur(db)
  if (shippingEur == null) {
    console.error("VIGA: vevor tarnetasu määramata (config/suppliers.yaml) — ei saa läve arvutada.")
    process.exit(2)
  }
  const custNet = customerShippingNetEur(db, vatPct)
  const threshold = shippingEur - custNet // üksikmüügil kahjum kui rea neto-marginaal < see

  // Toote-skann (sama rea-allikas kui countLossAtShipping): gross + viimane margin-fraktsioon.
  const raw = psql(
    db,
    `SELECT p.id, pr.amount AS gross_cents,
            (SELECT margin FROM price_history ph WHERE ph.variant_id = pv.id ORDER BY changed_at DESC LIMIT 1) AS mf
       FROM product p
       JOIN product_variant pv ON pv.product_id = p.id
       JOIN product_variant_price_set pvps ON pvps.variant_id = pv.id
       JOIN price pr ON pr.price_set_id = pvps.price_set_id AND pr.currency_code = 'eur'
      WHERE p.status = 'published'`
  )
  const div = 1 + vatPct / 100
  let scanned = 0
  let floor = null
  const losers = [] // {id, margin_eur, gross_eur}
  for (const line of raw.split("\n")) {
    if (!line) continue
    const [id, grossStr, mfStr] = line.split("\t")
    const gross = Number(grossStr)
    const mf = mfStr === "" || mfStr == null ? NaN : Number(mfStr)
    if (!Number.isFinite(gross) || !Number.isFinite(mf)) continue
    scanned++
    const retailNet = gross / 100 / div
    const costNet = retailNet * (1 - mf) // cost_net = retail_net ÷ markup (mf = 1 − 1/markup)
    // UUS markup PROPONEERITUD astmetest (sama tootmis-transform):
    const sel = selectMarkup({ cost_net: costNet, supplier: "vevor", stock_source: "dropship", categories: [] }, cfg)
    const newRetailNet = costNet * sel.markup
    const newMarginEur = newRetailNet - costNet // rea neto-marginaal (üks tükk)
    if (floor == null || newMarginEur < floor) floor = newMarginEur
    if (newMarginEur < threshold) losers.push({ id, margin_eur: newMarginEur, gross_eur: gross / 100 })
  }
  losers.sort((a, b) => a.margin_eur - b.margin_eur)
  const count = losers.length

  // Näited (title) — ainult kahjumi korral, 10 madalaimat
  let examples = []
  if (count > 0) {
    const ids = losers.slice(0, EXAMPLE_N).map((l) => l.id)
    const inList = ids.map((i) => `'${i.replace(/'/g, "''")}'`).join(",")
    const titleRows = psql(db, `SELECT id, COALESCE(metadata->>'title_et', title) FROM product WHERE id IN (${inList})`)
    const titleMap = new Map()
    for (const line of titleRows.split("\n")) {
      if (!line) continue
      const idx = line.indexOf("\t")
      if (idx > 0) titleMap.set(line.slice(0, idx), line.slice(idx + 1))
    }
    examples = losers.slice(0, EXAMPLE_N).map((l) => ({
      id: l.id,
      title: titleMap.get(l.id) || null,
      margin_eur: Math.round(l.margin_eur * 100) / 100,
      gross_eur: Math.round(l.gross_eur * 100) / 100,
    }))
  }

  const result = {
    ok: count === 0,
    count,
    scanned,
    threshold_net_eur: Math.round(threshold * 100) / 100,
    shipping_net_eur: Math.round(shippingEur * 100) / 100,
    customer_shipping_net_eur: Math.round(custNet * 100) / 100,
    margin_floor_eur: floor != null ? Math.round(floor * 100) / 100 : null,
    vat_rate_pct: vatPct,
    examples,
  }

  if (JSON_OUT) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    console.log("ASTME-MARKUP KAHJUMI-VÄRAV (config/pricing-rules.yaml)")
    console.log(`  Skannitud tooteid:        ${result.scanned}`)
    console.log(`  Tarnija tarnetasu (neto): ${result.shipping_net_eur.toFixed(2)} €`)
    console.log(`  Kliendi tarnetasu (neto): ${result.customer_shipping_net_eur.toFixed(2)} €`)
    console.log(`  Kahjumi-lävi:             ${result.threshold_net_eur.toFixed(2)} €  (marginaal < lävi → kahjum)`)
    console.log(`  Madalaim uus marginaal:   ${result.margin_floor_eur != null ? result.margin_floor_eur.toFixed(2) + " €" : "—"}`)
    console.log("")
    if (count === 0) {
      console.log(`  ✓ VÄRAV LÄBI — 0 toodet jääks üksikmüügil kahjumisse.`)
    } else {
      console.log(`  ✗ VÄRAV KUKUB — ${count} toodet jääks üksikmüügil kahjumisse (marginaal < ${result.threshold_net_eur.toFixed(2)} €).`)
      console.log(`  ${Math.min(count, EXAMPLE_N)} madalaimat:`)
      for (const e of examples) {
        console.log(`    - ${(e.title || e.id).slice(0, 70)} — marginaal ${e.margin_eur.toFixed(2)} € (hind ${e.gross_eur.toFixed(2)} €)`)
      }
    }
  }
  process.exit(count === 0 ? 0 : 1)
}

try {
  main()
} catch (e) {
  console.error("VIGA:", e.message)
  process.exit(2)
}
