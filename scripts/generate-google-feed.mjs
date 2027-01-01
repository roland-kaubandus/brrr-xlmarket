#!/usr/bin/env node
/**
 * Google Merchant Center (Shopping) XML tootefeed — xlmarket.ee
 *
 * Väljund: data/feeds/google-feed-{locale}.xml  (OUTPUT_PATH env kirjutab üle → Coolifys /data/...)
 * Allikas + kõlblikkus + kategooria: scripts/lib/feed-common.mjs (JAGATUD SSoT, HARD RULE #5).
 *
 * LOCALE-PARAMETER (Tarmo 2027-01-01, HARD RULE #14): FEED_LOCALE env (et|en|ru) valib profiili
 * (feed-common FEED_LOCALES). Iga keel emititakse OMA keele tekstiga, tõlkimata → VÄLJA SELLEST
 * feedist. Uus keel = profiili-rida + tõlked, 0 koodi. RU sama generaatoriga ilma koodita.
 * g:gtin = metadata.vevor_upc · g:mpn = metadata.vevor_sku · g:google_product_category = L1-kaart.
 *
 * HARD RULE #6: skaleerub 100× ilma inimeseta. HARD RULE #5: feed-gen = pipeline-hook (fail-loud).
 * Spec: https://support.google.com/merchants/answer/7052112
 */

import { writeFileSync, mkdirSync } from "node:fs"
import { join, dirname } from "node:path"
import { fetchInStockIds } from "./lib/feed-instock.mjs"
import { STORE_URL } from "./lib/site-config.mjs"
import {
  PROJECT_ROOT, MEDUSA_URL, requireEnv, escapeXml, truncate, formatPrice,
  loadCategoryMap, googleCategoryForProduct, fetchCategoryTree, fetchAllProducts,
  collectEligible, failIfTooSmall, feedLocaleProfile,
} from "./lib/feed-common.mjs"

const { API_KEY } = requireEnv()
const FEED_LOCALE = process.env.FEED_LOCALE || "et"
const PROFILE = feedLocaleProfile(FEED_LOCALE)
const OUTPUT_PATH = process.env.OUTPUT_PATH || join(PROJECT_ROOT, "data", "feeds", `google-feed-${FEED_LOCALE}.xml`)
const CATEGORY_MAP = loadCategoryMap()

function generateXml(records, catTree) {
  const lines = []
  lines.push('<?xml version="1.0" encoding="UTF-8"?>')
  lines.push('<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">')
  lines.push("<channel>")
  lines.push(`  <title>${escapeXml(PROFILE.channelTitle)}</title>`)
  lines.push(`  <link>${STORE_URL}${PROFILE.urlPrefix}</link>`)
  lines.push(`  <description>${escapeXml(PROFILE.channelDesc)}</description>`)

  let gcatCount = 0
  for (const r of records) {
    const title = truncate(r.title, 150)
    // Outlet (used) → lisa seisukord + puudus kirjeldusse, et ostja seda feedis näeks (keele-profiil).
    const condSuffix = r.condition === "used"
      ? ` ${PROFILE.conditionSuffixLabel}: ${r.conditionLabel}.${r.defect ? " " + r.defect : ""}`
      : ""
    const description = truncate(r.desc + condSuffix, 5000)
    const url = `${STORE_URL}${PROFILE.urlPrefix}/toode/${r.handle}`
    const gcat = googleCategoryForProduct(r.product, catTree, CATEGORY_MAP)
    const productType = r.categories[0] || ""

    lines.push("  <item>")
    lines.push(`    <g:id>${escapeXml(r.sku)}</g:id>`)
    lines.push(`    <g:title>${escapeXml(title)}</g:title>`)
    lines.push(`    <g:description>${escapeXml(description)}</g:description>`)
    lines.push(`    <g:link>${escapeXml(url)}</g:link>`)
    lines.push(`    <g:image_link>${escapeXml(r.thumbnail)}</g:image_link>`)
    for (const img of r.gallery) lines.push(`    <g:additional_image_link>${escapeXml(img)}</g:additional_image_link>`)
    lines.push(`    <g:availability>in stock</g:availability>`)
    lines.push(`    <g:price>${formatPrice(r.price)}</g:price>`)
    lines.push(`    <g:brand>VEVOR</g:brand>`)
    lines.push(`    <g:condition>${escapeXml(r.condition)}</g:condition>`)
    if (r.gtin) lines.push(`    <g:gtin>${escapeXml(r.gtin)}</g:gtin>`)
    if (r.mpn) lines.push(`    <g:mpn>${escapeXml(r.mpn)}</g:mpn>`)
    lines.push(`    <g:identifier_exists>${r.gtin ? "yes" : "no"}</g:identifier_exists>`)
    if (productType) lines.push(`    <g:product_type>${escapeXml(productType)}</g:product_type>`)
    if (gcat) { lines.push(`    <g:google_product_category>${escapeXml(gcat)}</g:google_product_category>`); gcatCount++ }
    if (Number.isFinite(r.weightKg) && r.weightKg > 0) {
      lines.push(`    <g:shipping_weight>${r.weightKg.toFixed(2)} kg</g:shipping_weight>`)
    }
    lines.push("  </item>")
  }

  lines.push("</channel>")
  lines.push("</rss>")
  return { xml: lines.join("\n"), gcatCount }
}

async function main() {
  console.log("Google Merchant XML feed generator")
  console.log("==================================")
  console.log(`Locale:     ${FEED_LOCALE} (title=${PROFILE.titleKey}, desc=${PROFILE.descKey}, url${PROFILE.urlPrefix})`)
  console.log(`Medusa API: ${MEDUSA_URL}`)
  console.log(`Store URL:  ${STORE_URL}`)
  console.log(`Output:     ${OUTPUT_PATH}`)
  console.log(`Kat-kaart:  ${Object.keys(CATEGORY_MAP).length} L1-nime`)

  const catTree = await fetchCategoryTree(API_KEY)
  console.log(`Kategooriaid (L1-esivanema kõndimiseks): ${catTree.size}`)
  const products = await fetchAllProducts(API_KEY)
  console.log(`Total products fetched: ${products.length}`)
  const inStockIds = await fetchInStockIds()
  console.log(`In-stock products (Meili): ${inStockIds.size}`)

  const { records, stats } = collectEligible(products, inStockIds, FEED_LOCALE)
  const { xml, gcatCount } = generateXml(records, catTree)

  console.log(`  Feedis (emitted): ${stats.emitted}`)
  console.log(`  Välja: väljamüüdud=${stats.oos} · hinnata=${stats.noPrice} · tõlkimata=${stats.notTranslated} · pildita=${stats.noImage}`)
  console.log(`  GTIN puudu (identifier_exists=no): ${stats.noGtin}`)
  console.log(`  google_product_category: ${gcatCount}/${stats.emitted}`)

  failIfTooSmall(stats.emitted, 1000, `Google feed (${FEED_LOCALE})`)

  mkdirSync(dirname(OUTPUT_PATH), { recursive: true })
  writeFileSync(OUTPUT_PATH, xml, "utf-8")
  const sizeMb = (Buffer.byteLength(xml, "utf-8") / 1024 / 1024).toFixed(2)
  console.log(`\nFeed written: ${OUTPUT_PATH} (${sizeMb} MB, ${stats.emitted} toodet)`)
  console.log("Done!")
}

main().catch((err) => { console.error("FATAL:", err.message); process.exit(1) })
