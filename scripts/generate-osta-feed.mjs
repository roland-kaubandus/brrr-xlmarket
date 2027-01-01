#!/usr/bin/env node
/**
 * osta.ee XML tootefeed — xlmarket.ee
 *
 * Väljund: data/feeds/osta-ee.xml  (OUTPUT_PATH env kirjutab üle → Coolifys /data/osta-ee.xml)
 * Allikas + kõlblikkus: scripts/lib/feed-common.mjs (JAGATUD SSoT, HARD RULE #5 — sama kui Google/Meta).
 *
 * ET-ONLY (osta.ee on Eesti turg → ET loomulik, EI locale-parametriseeritud). AINULT title_et JA
 * description_et. Tõlkimata → VÄLJA. Hind/laoseis = sama tõde mis Google/Meta (collectEligible).
 *
 * osta.ee vorming:
 *   <offers><offer>
 *     <id> <name> <description> <url> <price> <image> <category>
 *   </offer></offers>
 */

import { writeFileSync, mkdirSync } from "node:fs"
import { join, dirname } from "node:path"
import { fetchInStockIds } from "./lib/feed-instock.mjs"
import { STORE_URL } from "./lib/site-config.mjs"
import {
  PROJECT_ROOT, MEDUSA_URL, requireEnv, escapeXml, truncate, formatPrice,
  fetchAllProducts, collectEligible, failIfTooSmall, feedLocaleProfile,
} from "./lib/feed-common.mjs"

const { API_KEY } = requireEnv()
const OUTPUT_PATH = process.env.OUTPUT_PATH || join(PROJECT_ROOT, "data", "feeds", "osta-ee.xml")
const ET_PREFIX = feedLocaleProfile("et").urlPrefix // otse-200 (väldib 307 /toode → /et/toode)

function generateXml(records) {
  const lines = []
  lines.push('<?xml version="1.0" encoding="UTF-8"?>')
  lines.push("<offers>")

  for (const r of records) {
    const title = truncate(r.title, 60)
    // osta.ee skeemis pole seisukorra-elementi → Outlet (used) puhul lisa seisukord kirjeldusse.
    const condSuffix = r.condition === "used" ? ` Seisukord: ${r.conditionLabel}.` : ""
    const description = truncate(r.desc + condSuffix, 300)
    const category = r.categories[0] || "Muud"
    const url = `${STORE_URL}${ET_PREFIX}/toode/${r.handle}`

    lines.push("  <offer>")
    lines.push(`    <id>${escapeXml(r.sku)}</id>`)
    lines.push(`    <name>${escapeXml(title)}</name>`)
    lines.push(`    <description>${escapeXml(description)}</description>`)
    lines.push(`    <url>${escapeXml(url)}</url>`)
    lines.push(`    <price>${formatPrice(r.price)}</price>`)
    lines.push(`    <image>${escapeXml(r.thumbnail)}</image>`)
    lines.push(`    <category>${escapeXml(category)}</category>`)
    lines.push("  </offer>")
  }

  lines.push("</offers>")
  return lines.join("\n")
}

async function main() {
  console.log("osta.ee XML feed generator")
  console.log("==========================")
  console.log(`Medusa API: ${MEDUSA_URL}`)
  console.log(`Store URL:  ${STORE_URL}`)
  console.log(`Output:     ${OUTPUT_PATH}`)

  const products = await fetchAllProducts(API_KEY)
  console.log(`Total products fetched: ${products.length}`)
  const inStockIds = await fetchInStockIds()
  console.log(`In-stock products (Meili): ${inStockIds.size}`)

  const { records, stats } = collectEligible(products, inStockIds)
  const xml = generateXml(records)

  console.log(`  Feedis (emitted): ${stats.emitted}`)
  console.log(`  Välja: väljamüüdud=${stats.oos} · hinnata=${stats.noPrice} · tõlkimata=${stats.notTranslated} · pildita=${stats.noImage}`)

  failIfTooSmall(stats.emitted, 1000, "osta.ee feed")

  mkdirSync(dirname(OUTPUT_PATH), { recursive: true })
  writeFileSync(OUTPUT_PATH, xml, "utf-8")
  const sizeMb = (Buffer.byteLength(xml, "utf-8") / 1024 / 1024).toFixed(2)
  console.log(`\nFeed written: ${OUTPUT_PATH} (${sizeMb} MB, ${stats.emitted} toodet)`)
  console.log("Done!")
}

main().catch((err) => { console.error("FATAL:", err.message); process.exit(1) })
