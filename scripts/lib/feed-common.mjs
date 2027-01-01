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
 * LOCALE-PARAMETRISEERITUD (Tarmo 2027-01-01, HARD RULE #14 — kõik keeled kõikjal, ka feedid):
 * üks SSoT-generaator, locale-parameeter (FEED_LOCALES profiil). Iga keel emititakse OMA
 * keele tekstidega (et→title_et, en→title_en_clean, ru→title_ru) eraldi feed-faili
 * (google-feed-{locale}.xml jne). Uus keel = üks profiili-rida + tõlked, 0 koodimuudatust.
 * RU tuleb sama generaatoriga ilma koodita (profiili-rida juba olemas).
 *
 * KEELE-ISOLATSIOON (26.12 otsus jääb kehtima PER FEED): ühe keele feedi läheb AINULT selle
 * keele tekstiga toode (title+description MÕLEMAD olemas). Tõlkimata → VÄLJA SELLEST feedist,
 * kuni tõlgitud. Keeltevahelist fallback'i EI OLE (ET-feedis pole EN-fallback'i jne).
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

// ── LOCALE-PROFIIL SSoT (HARD RULE #14 — uus keel = üks rida, 0 koodimuudatust) ──
//    titleKey/descKey = millistelt metadata-väljadelt selle keele tekst tuleb (EN-master =
//    title_en_clean/description_en_clean). urlPrefix = storefront locale-segment (otse-200,
//    väldib 307). channelTitle/Desc = feed-kanali päis selles keeles. conditionSuffixLabel +
//    outletCondition = Outlet-seisundi sildid selles keeles (peegeldab storefront
//    return-taxonomy.ts → OUTLET_CONDITIONS; koode muutes uuenda mõlemat). Tarnija-agnostiline.
export const FEED_LOCALES = {
  et: {
    titleKey: "title_et", descKey: "description_et", urlPrefix: "/et",
    channelTitle: "XLMARKET",
    channelDesc: "Kvaliteetsed tööriistad, seadmed ja kodukaup soodsa hinnaga.",
    conditionSuffixLabel: "Seisukord",
    outletCondition: { avatud_pakend: "Avatud pakend", rikutud_pakend: "Rikutud pakend", kasutatud: "Kasutatud", kahjustatud: "Defektiga toode" },
  },
  en: {
    titleKey: "title_en_clean", descKey: "description_en_clean", urlPrefix: "/en",
    channelTitle: "XLMARKET",
    channelDesc: "Quality tools, equipment and home goods at affordable prices.",
    conditionSuffixLabel: "Condition",
    outletCondition: { avatud_pakend: "Open box", rikutud_pakend: "Damaged packaging", kasutatud: "Used", kahjustatud: "Defective item" },
  },
  ru: {
    titleKey: "title_ru", descKey: "description_ru", urlPrefix: "/ru",
    channelTitle: "XLMARKET",
    channelDesc: "Качественные инструменты, оборудование и товары для дома по доступным ценам.",
    conditionSuffixLabel: "Состояние",
    outletCondition: { avatud_pakend: "Вскрытая упаковка", rikutud_pakend: "Повреждённая упаковка", kasutatud: "Б/у", kahjustatud: "Товар с дефектом" },
  },
}

// Fail-loud kui tundmatu locale (HARD RULE #5 — vigane sisend ei tohi vaikselt läbi lipsata).
export function feedLocaleProfile(locale) {
  const p = FEED_LOCALES[locale]
  if (!p) { console.error(`FATAL: tundmatu feed-locale "${locale}" (lubatud: ${Object.keys(FEED_LOCALES).join(", ")})`); process.exit(1) }
  return p
}

/**
 * KÕLBLIKKUS-VÄRAV (SSoT) — iga feed kasutab SAMA filtrit, samas järjekorras:
 *   laos (Meili in_stock) → hind > 0 → selle KEELE tõlge (title JA description) → pilt.
 * `locale` valib profiili (millised metadata-väljad loetakse). Tagastab normaliseeritud
 * kirjete massiivi + stats (miks väljas). Kirje väljad on keele-neutraalsed (title/desc/
 * conditionLabel) — vorming lisab STORE_URL + urlPrefix ise profiilist (HARD RULE #14).
 */
export function collectEligible(products, inStockIds, locale = "et") {
  const profile = feedLocaleProfile(locale)
  const records = []
  const stats = { total: products.length, emitted: 0, oos: 0, noPrice: 0, notTranslated: 0, noImage: 0, noGtin: 0 }

  for (const product of products) {
    const variant = product.variants?.[0]
    const price = variant?.calculated_price?.calculated_amount
    const meta = product.metadata || {}
    const titleLoc = (meta[profile.titleKey] || "").toString().trim()
    const descLoc = (meta[profile.descKey] || "").toString().trim()
    const thumbnail = product.thumbnail || ""

    // KÕLBLIKKUS-VÄRAV — SSoT reegel scripts/lib/eligibility-core.mjs (HARD RULE #5).
    // eligibility-core väljanimed titleEt/descEt on geneerilised "selle keele title/desc" —
    // anname siin valitud keele teksti. "notEt" → stats.notTranslated (keele-neutraalne).
    const reason = eligibilityReason(
      { inStock: inStockIds.has(String(product.id)), priceCents: price, titleEt: titleLoc, descEt: descLoc, thumbnail },
      stripHtml,
    )
    if (reason) { stats[reason === "notEt" ? "notTranslated" : reason]++; continue }

    const cleanTitle = stripHtml(titleLoc)
    const cleanDesc = stripHtml(descLoc)

    const gtin = validGtin(meta.vevor_upc)
    if (!gtin) stats.noGtin++

    // Outlet (tagastatud ühik) → "used"; muidu "new". Silt selle keele profiilist. Tarnija-agnostiline.
    const isOutlet = !!meta.outlet || meta.condition_feed === "used"
    const condition = isOutlet ? "used" : "new"
    const conditionLabel = isOutlet ? (profile.outletCondition[meta.outlet_condition] || "") : ""
    const defect = String(meta.outlet_defect || "")

    records.push({
      product,
      sku: variant.sku || meta.vevor_sku || product.id,
      handle: product.handle,
      title: cleanTitle,
      desc: cleanDesc,
      price,
      thumbnail,
      gallery: galleryImages(meta, thumbnail),
      gtin,
      mpn: (meta.vevor_sku || "").toString().trim(),
      weightKg: parseFloat(meta.weight_kg),
      categories: (product.categories || []).map((c) => c?.name).filter(Boolean),
      condition,
      conditionLabel,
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
