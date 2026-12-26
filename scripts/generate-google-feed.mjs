#!/usr/bin/env node
/**
 * Google Merchant Center (Shopping) XML tootefeed — xlmarket.ee
 *
 * Väljund: data/feeds/google-feed.xml  (OUTPUT_PATH env kirjutab üle → Coolifys /data/google-feed.xml)
 * Allikas: Medusa Store API (sama kui generate-facebook-feed.mjs) + product.metadata.
 *
 * ERINEVUSED Facebookist (Tarmo 2026-12-26):
 *  1. AINULT eestikeelsed tooted — nõuab metadata.title_et JA description_et. Tõlkimata → VÄLJA
 *     (MITTE EN fallback). Kuni toode tõlgitud, feedi EI lähe.
 *  2. g:gtin = metadata.vevor_upc (100% katvus) · g:mpn = metadata.vevor_sku.
 *  3. g:shipping_weight = metadata.weight_kg · additional_image_link = gallery_images.
 *  4. g:identifier_exists = yes (meil on gtin + brand).
 *  5. URL-id = STORE_URL (site-config SSoT, env-põhine → vaikimisi prod https://xlmarket.ee).
 *  6. g:google_product_category = config/google-product-category-map.yaml (ET L1 → Google tee);
 *     mitte-vaste → väli jäetakse välja (Google klassifitseerib ise — ohutu vaikimisi).
 *
 * HARD RULE #6: skaleerub 100× ilma inimeseta. HARD RULE #5: feed-gen = pipeline-hook (fail-loud).
 *
 * Usage: node scripts/generate-google-feed.mjs
 * Spec:  https://support.google.com/merchants/answer/7052112
 */

import { writeFileSync, mkdirSync, readFileSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { fetchInStockIds } from "./lib/feed-instock.mjs"
import { STORE_URL } from "./lib/site-config.mjs"

const __dirname = dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = join(__dirname, "..")

const MEDUSA_URL = process.env.MEDUSA_URL || "http://127.0.0.1:9001"
const API_KEY = process.env.MEDUSA_API_KEY
if (!API_KEY) { console.error("MEDUSA_API_KEY env var is required"); process.exit(1) }
const REGION_ID = process.env.MEDUSA_REGION_ID
if (!REGION_ID) { console.error("MEDUSA_REGION_ID env var is required"); process.exit(1) }
const BATCH_SIZE = 200
const OUTPUT_PATH = process.env.OUTPUT_PATH || join(PROJECT_ROOT, "data", "feeds", "google-feed.xml")

// ── Google kategooria-kaardistus (SSoT yaml, minimaalne parser — key: "value" read) ──
function loadCategoryMap() {
  const map = {}
  try {
    const raw = readFileSync(join(PROJECT_ROOT, "config", "google-product-category-map.yaml"), "utf-8")
    for (const line of raw.split("\n")) {
      const t = line.trim()
      if (!t || t.startsWith("#")) continue
      const m = t.match(/^"([^"]+)"\s*:\s*"([^"]+)"\s*$/)
      if (m) map[m[1]] = m[2]
    }
  } catch (e) {
    console.error("WARN: google-product-category-map.yaml lugemine ebaõnnestus:", e.message)
  }
  return map
}
const CATEGORY_MAP = loadCategoryMap()

function stripHtml(html) {
  if (!html) return ""
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim()
}

function truncate(text, maxLen) {
  if (!text || text.length <= maxLen) return text
  const truncated = text.substring(0, maxLen)
  const lastSpace = truncated.lastIndexOf(" ")
  return lastSpace > maxLen * 0.7 ? truncated.substring(0, lastSpace) : truncated
}

function escapeXml(str) {
  if (!str) return ""
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

function formatPrice(amountInCents) {
  return (amountInCents / 100).toFixed(2) + " EUR"
}

// GTIN kehtivus: 8/12/13/14-kohaline number (UPC-12 meil). Vale → väli välja (identifier_exists=no).
function validGtin(v) {
  if (!v) return null
  const s = String(v).trim()
  return /^\d{8}$|^\d{12,14}$/.test(s) ? s : null
}

// Galerii-pildid: metadata.gallery_images kas massiiv või JSON-string. Max 10 (Google limiit).
function galleryImages(meta, thumbnail) {
  let arr = meta?.gallery_images
  if (typeof arr === "string") { try { arr = JSON.parse(arr) } catch { arr = [] } }
  if (!Array.isArray(arr)) return []
  return arr
    .map((x) => (typeof x === "string" ? x : x?.url))
    .filter((u) => u && u !== thumbnail)
    .slice(0, 10)
}

// Tooted on seotud L3-lehtedega (nt "Lihvmasinad"), AGA kaart on L1-nimedega
// ("Tööriistad ja tarvikud"). → kõnni iga kategooria L1-esivanemani (parent==null) ja mapi SEE.
// L1-komplekt on väike (~19) ja stabiilne → uus L1 = üks rida kaardis, 0 koodi (HARD RULE #14).
function resolveL1Name(catId, tree) {
  let cur = catId
  const seen = new Set()
  while (cur && tree.has(cur) && !seen.has(cur)) {
    seen.add(cur)
    const node = tree.get(cur)
    if (!node.parent) return node.name // juur = L1
    cur = node.parent
  }
  return null
}

function googleCategoryFor(product, tree) {
  for (const c of product.categories || []) {
    if (!c?.id) continue
    const l1 = resolveL1Name(c.id, tree)
    if (l1 && CATEGORY_MAP[l1]) return CATEGORY_MAP[l1]
  }
  return null // mitte-vaste → jäta väli välja (Google klassifitseerib ise — ohutu vaikimisi)
}

// Too KÕIK kategooriad (id → {name, parent}) → L1-esivanema kõndimiseks.
async function fetchCategoryTree() {
  const tree = new Map()
  let offset = 0
  let total = Infinity
  const fields = "id,name,parent_category_id"
  while (offset < total) {
    const url = `${MEDUSA_URL}/store/product-categories?limit=${BATCH_SIZE}&offset=${offset}&fields=${fields}`
    const res = await fetch(url, { headers: { "x-publishable-api-key": API_KEY } })
    if (!res.ok) throw new Error(`Medusa product-categories error: ${res.status} ${res.statusText}`)
    const data = await res.json()
    total = data.count
    for (const c of data.product_categories || []) {
      tree.set(c.id, { name: c.name, parent: c.parent_category_id || null })
    }
    offset += BATCH_SIZE
  }
  return tree
}

async function fetchAllProducts() {
  const products = []
  let offset = 0
  let total = Infinity
  // metadata KAASA (title_et/description_et/vevor_upc/vevor_sku/weight_kg/gallery_images)
  const fields = "id,title,handle,metadata,thumbnail,variants.calculated_price,variants.sku,categories.id,categories.name"

  while (offset < total) {
    const url = `${MEDUSA_URL}/store/products?region_id=${REGION_ID}&limit=${BATCH_SIZE}&offset=${offset}&fields=${fields}`
    const res = await fetch(url, { headers: { "x-publishable-api-key": API_KEY } })
    if (!res.ok) throw new Error(`Medusa API error: ${res.status} ${res.statusText}`)
    const data = await res.json()
    total = data.count
    products.push(...data.products)
    offset += BATCH_SIZE
    if (offset % 2000 === 0 || offset >= total) {
      console.log(`  Fetched ${Math.min(offset, total)}/${total} products`)
    }
  }
  return products
}

function generateXml(products, inStockIds, catTree) {
  const lines = []
  lines.push('<?xml version="1.0" encoding="UTF-8"?>')
  lines.push('<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">')
  lines.push("<channel>")
  lines.push("  <title>XLMARKET</title>")
  lines.push(`  <link>${STORE_URL}</link>`)
  lines.push("  <description>Kvaliteetsed tööriistad, seadmed ja kodukaup soodsa hinnaga.</description>")

  const stats = { emitted: 0, oos: 0, noPrice: 0, notEt: 0, noImage: 0, noGtin: 0, gcat: 0 }

  for (const product of products) {
    if (!inStockIds.has(String(product.id))) { stats.oos++; continue }

    const variant = product.variants?.[0]
    const price = variant?.calculated_price?.calculated_amount
    if (!price || price <= 0) { stats.noPrice++; continue }

    const meta = product.metadata || {}
    // Täpsustus 1: AINULT eestikeelsed — title_et JA description_et peavad olema. Muidu VÄLJA.
    const titleEt = (meta.title_et || "").toString().trim()
    const descEt = (meta.description_et || "").toString().trim()
    if (!titleEt || !descEt) { stats.notEt++; continue }

    const thumbnail = product.thumbnail || ""
    if (!thumbnail) { stats.noImage++; continue }

    const title = truncate(stripHtml(titleEt), 150)
    const description = truncate(stripHtml(descEt), 5000)
    if (!title || !description) { stats.notEt++; continue }

    const sku = variant.sku || meta.vevor_sku || product.id
    const gtin = validGtin(meta.vevor_upc)
    const mpn = (meta.vevor_sku || "").toString().trim()
    const url = `${STORE_URL}/toode/${product.handle}`
    const gcat = googleCategoryFor(product, catTree)
    const productType = (product.categories || []).map((c) => c?.name).filter(Boolean)[0] || ""
    const weightKg = parseFloat(meta.weight_kg)
    const gallery = galleryImages(meta, thumbnail)

    if (!gtin) stats.noGtin++

    lines.push("  <item>")
    lines.push(`    <g:id>${escapeXml(sku)}</g:id>`)
    lines.push(`    <g:title>${escapeXml(title)}</g:title>`)
    lines.push(`    <g:description>${escapeXml(description)}</g:description>`)
    lines.push(`    <g:link>${escapeXml(url)}</g:link>`)
    lines.push(`    <g:image_link>${escapeXml(thumbnail)}</g:image_link>`)
    for (const img of gallery) lines.push(`    <g:additional_image_link>${escapeXml(img)}</g:additional_image_link>`)
    lines.push(`    <g:availability>in stock</g:availability>`)
    lines.push(`    <g:price>${formatPrice(price)}</g:price>`)
    lines.push(`    <g:brand>VEVOR</g:brand>`)
    lines.push(`    <g:condition>new</g:condition>`)
    if (gtin) lines.push(`    <g:gtin>${escapeXml(gtin)}</g:gtin>`)
    if (mpn) lines.push(`    <g:mpn>${escapeXml(mpn)}</g:mpn>`)
    lines.push(`    <g:identifier_exists>${gtin ? "yes" : "no"}</g:identifier_exists>`)
    if (productType) lines.push(`    <g:product_type>${escapeXml(productType)}</g:product_type>`)
    if (gcat) { lines.push(`    <g:google_product_category>${escapeXml(gcat)}</g:google_product_category>`); stats.gcat++ }
    if (Number.isFinite(weightKg) && weightKg > 0) {
      lines.push(`    <g:shipping_weight>${weightKg.toFixed(2)} kg</g:shipping_weight>`)
    }
    lines.push("  </item>")
    stats.emitted++
  }

  lines.push("</channel>")
  lines.push("</rss>")

  console.log(`  Feedis (emitted): ${stats.emitted}`)
  console.log(`  Välja: väljamüüdud=${stats.oos} · hinnata=${stats.noPrice} · tõlkimata(ET puudu)=${stats.notEt} · pildita=${stats.noImage}`)
  console.log(`  GTIN puudu (emittedist, identifier_exists=no): ${stats.noGtin}`)
  console.log(`  google_product_category määratud: ${stats.gcat}/${stats.emitted} (ülejäänu → Google auto-klass.)`)
  return { xml: lines.join("\n"), stats }
}

async function main() {
  console.log("Google Merchant XML feed generator")
  console.log("==================================")
  console.log(`Medusa API: ${MEDUSA_URL}`)
  console.log(`Store URL:  ${STORE_URL}`)
  console.log(`Output:     ${OUTPUT_PATH}`)
  console.log(`Kat-kaart:  ${Object.keys(CATEGORY_MAP).length} L1-nime`)
  console.log("")

  console.log("Fetching category tree from Medusa...")
  const catTree = await fetchCategoryTree()
  console.log(`Kategooriaid (L1-esivanema kõndimiseks): ${catTree.size}`)

  console.log("Fetching products from Medusa...")
  const products = await fetchAllProducts()
  console.log(`Total products fetched: ${products.length}`)

  console.log("Fetching in-stock set from Meili...")
  const inStockIds = await fetchInStockIds()
  console.log(`In-stock products (Meili): ${inStockIds.size}`)

  console.log("Generating XML...")
  const { xml, stats } = generateXml(products, inStockIds, catTree)

  // FAIL-LOUD (HARD RULE #5): tühi/kahtlaselt väike feed → exit != 0 (cron Telegram-ib).
  if (stats.emitted < 1000) {
    console.error(`FATAL: feed liiga väike (emitted=${stats.emitted} < 1000) — allikas katki?`)
    process.exit(1)
  }

  mkdirSync(dirname(OUTPUT_PATH), { recursive: true })
  writeFileSync(OUTPUT_PATH, xml, "utf-8")
  const sizeMb = (Buffer.byteLength(xml, "utf-8") / 1024 / 1024).toFixed(2)
  console.log(`\nFeed written: ${OUTPUT_PATH} (${sizeMb} MB, ${stats.emitted} toodet)`)
  console.log("Done!")
}

main().catch((err) => {
  console.error("FATAL:", err.message)
  process.exit(1)
})
