/**
 * feed-common.mjs — JAGATUD feed-generaatori SSoT (HARD RULE #5: üks transform, mitu kutsujat).
 *
 * Kõik väljuvad tootefeedid (Google Merchant, osta.ee, Meta/Facebook Commerce) kasutavad SAMA:
 *  - allikat (Medusa Store API + product.metadata),
 *  - kõlblikkuse-väravat (laos + hind + ET-tõlge + pilt),
 *  - kategooria-lahendust (L1-esivanem → config/google-product-category-map.yaml).
 *
 * Iga feed erineb AINULT XML-vormingus (emit-funktsioon). Nii ei lahkne feedid kunagi
 * kõlblikkuse ega hinna/laoseisu osas — üks tõde, kolm vormingut.
 *
 * ET-ONLY (Tarmo 2026-12-26): feedi läheb AINULT tõlgitud toode (metadata.title_et JA
 * description_et). EN-fallback EI OLE — tõlkimata toode jääb feedist välja, kuni tõlgitud.
 */

import { readFileSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { eligibilityReason } from "../../backend/scripts/lib/eligibility-core.mjs"

const __dirname = dirname(fileURLToPath(import.meta.url))
export const PROJECT_ROOT = join(__dirname, "..", "..")

export const MEDUSA_URL = process.env.MEDUSA_URL || "http://127.0.0.1:9001"
export const REGION_ID = process.env.MEDUSA_REGION_ID
export const BATCH_SIZE = 200

// Kutsu iga generaatori alguses — fail-loud kui kohustuslik env puudu.
export function requireEnv() {
  const API_KEY = process.env.MEDUSA_API_KEY
  if (!API_KEY) { console.error("MEDUSA_API_KEY env var is required"); process.exit(1) }
  if (!REGION_ID) { console.error("MEDUSA_REGION_ID env var is required"); process.exit(1) }
  return { API_KEY, REGION_ID }
}

// ── Teksti-abifunktsioonid (identne kõigis feedides) ──
export function stripHtml(html) {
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

export function truncate(text, maxLen) {
  if (!text || text.length <= maxLen) return text
  const truncated = text.substring(0, maxLen)
  const lastSpace = truncated.lastIndexOf(" ")
  return lastSpace > maxLen * 0.7 ? truncated.substring(0, lastSpace) : truncated
}

export function escapeXml(str) {
  if (!str) return ""
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

export function formatPrice(amountInCents) {
  return (amountInCents / 100).toFixed(2) + " EUR"
}

// GTIN kehtivus: 8/12/13/14-kohaline number (UPC-12 meil). Vale → null (identifier_exists=no).
export function validGtin(v) {
  if (!v) return null
  const s = String(v).trim()
  return /^\d{8}$|^\d{12,14}$/.test(s) ? s : null
}

// Galerii-pildid: metadata.gallery_images kas massiiv või JSON-string. Max 10.
export function galleryImages(meta, thumbnail) {
  let arr = meta?.gallery_images
  if (typeof arr === "string") { try { arr = JSON.parse(arr) } catch { arr = [] } }
  if (!Array.isArray(arr)) return []
  return arr
    .map((x) => (typeof x === "string" ? x : x?.url))
    .filter((u) => u && u !== thumbnail)
    .slice(0, 10)
}

// ── Google kategooria-kaardistus (SSoT yaml) ──
export function loadCategoryMap() {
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

// Kõnni kategooria L1-esivanemani (parent==null) ja tagasta SELLE nimi.
export function resolveL1Name(catId, tree) {
  let cur = catId
  const seen = new Set()
  while (cur && tree.has(cur) && !seen.has(cur)) {
    seen.add(cur)
    const node = tree.get(cur)
    if (!node.parent) return node.name
    cur = node.parent
  }
  return null
}

// Google-kategooria toote jaoks: iga kategooria L1-esivanem → kaardi vaste. Mitte-vaste → null.
export function googleCategoryForProduct(product, tree, map) {
  for (const c of product.categories || []) {
    if (!c?.id) continue
    const l1 = resolveL1Name(c.id, tree)
    if (l1 && map[l1]) return map[l1]
  }
  return null
}

// Too KÕIK kategooriad (id → {name, parent}) → L1-esivanema kõndimiseks.
export async function fetchCategoryTree(apiKey) {
  const tree = new Map()
  let offset = 0
  let total = Infinity
  const fields = "id,name,parent_category_id"
  while (offset < total) {
    const url = `${MEDUSA_URL}/store/product-categories?limit=${BATCH_SIZE}&offset=${offset}&fields=${fields}`
    const res = await fetch(url, { headers: { "x-publishable-api-key": apiKey } })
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

// Too KÕIK tooted metadata + kategooria-id-dega (kõik feedid kasutavad sama välja-komplekti).
export async function fetchAllProducts(apiKey) {
  const products = []
  let offset = 0
  let total = Infinity
  const fields =
    "id,title,handle,metadata,thumbnail,variants.calculated_price,variants.sku,categories.id,categories.name"
  while (offset < total) {
    const url = `${MEDUSA_URL}/store/products?region_id=${REGION_ID}&limit=${BATCH_SIZE}&offset=${offset}&fields=${fields}`
    const res = await fetch(url, { headers: { "x-publishable-api-key": apiKey } })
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

// ── Outlet-seisundi ET-sildid (HARD RULE #5: peegeldab SSoT-i
//    storefront/lib/return-taxonomy.ts → OUTLET_CONDITIONS { code, et }).
//    Feed-skriptid (.mjs) EI SAA importida storefront/-ist → kood siin inline'itud.
//    Koodi muutes uuenda MÕLEMAT (koodid = ainus kattuv osa). Tarnija-agnostiline. ──
const OUTLET_CONDITION_ET = {
  avatud_pakend: "Avatud pakend",
  rikutud_pakend: "Rikutud pakend",
  kasutatud: "Kasutatud",
  kahjustatud: "Defektiga toode",
}

/**
 * KÕLBLIKKUS-VÄRAV (SSoT) — iga feed kasutab SAMA filtrit, samas järjekorras:
 *   laos (Meili in_stock) → hind > 0 → ET-tõlge (title_et JA description_et) → pilt.
 * Tagastab normaliseeritud kirjete massiivi + stats (miks väljas).
 * Iga kirje sisaldab KÕIKE, mida ükski vorming vajab (STORE_URL lisab iga generaator ise).
 */
export function collectEligible(products, inStockIds) {
  const records = []
  const stats = { total: products.length, emitted: 0, oos: 0, noPrice: 0, notEt: 0, noImage: 0, noGtin: 0 }

  for (const product of products) {
    const variant = product.variants?.[0]
    const price = variant?.calculated_price?.calculated_amount
    const meta = product.metadata || {}
    const titleEt = (meta.title_et || "").toString().trim()
    const descEt = (meta.description_et || "").toString().trim()
    const thumbnail = product.thumbnail || ""

    // KÕLBLIKKUS-VÄRAV — SSoT reegel scripts/lib/eligibility-core.mjs (HARD RULE #5).
    // stripHtml = feed-common oma strip (indeks kasutab stripTagsBasic) → sama reegel, sama strip siin.
    const reason = eligibilityReason(
      { inStock: inStockIds.has(String(product.id)), priceCents: price, titleEt, descEt, thumbnail },
      stripHtml,
    )
    if (reason) { stats[reason]++; continue }

    const cleanTitle = stripHtml(titleEt)
    const cleanDesc = stripHtml(descEt)

    const gtin = validGtin(meta.vevor_upc)
    if (!gtin) stats.noGtin++

    // Outlet (tagastatud ühik) → "used"; muidu "new". Tarnija-agnostiline.
    const isOutlet = !!meta.outlet || meta.condition_feed === "used"
    const condition = isOutlet ? "used" : "new"
    const conditionLabelEt = isOutlet ? (OUTLET_CONDITION_ET[meta.outlet_condition] || "") : ""
    const defect = String(meta.outlet_defect || "")

    records.push({
      product,
      sku: variant.sku || meta.vevor_sku || product.id,
      handle: product.handle,
      titleEt: cleanTitle,
      descEt: cleanDesc,
      price,
      thumbnail,
      gallery: galleryImages(meta, thumbnail),
      gtin,
      mpn: (meta.vevor_sku || "").toString().trim(),
      weightKg: parseFloat(meta.weight_kg),
      categories: (product.categories || []).map((c) => c?.name).filter(Boolean),
      condition,
      conditionLabelEt,
      defect,
    })
    stats.emitted++
  }
  return { records, stats }
}

// FAIL-LOUD (HARD RULE #5): tühi/kahtlaselt väike feed → exit != 0 (cron Telegram-ib).
export function failIfTooSmall(emitted, min = 1000, label = "feed") {
  if (emitted < min) {
    console.error(`FATAL: ${label} liiga väike (emitted=${emitted} < ${min}) — allikas katki?`)
    process.exit(1)
  }
}
