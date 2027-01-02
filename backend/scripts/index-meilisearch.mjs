#!/usr/bin/env node
import fs from "fs"
import pg from "pg"
import { extractSpecs } from "../src/filters/spec-extractor.mjs"
import { generateFilterTokens } from "../src/filters/filter-profiles.mjs"
// ÜKS saadavuse-tõde: sama otsus juhib nii Meili `in_stock` (siin) kui Medusa `stocked_quantity`
// (sync-medusa-inventory.mjs). Vt lib/feed-stock.mjs — definitsioon EI TOHI lahkneda.
import { isOosFromFeed } from "./lib/feed-stock.mjs"
import { loadOwnStockMap } from "./lib/own-stock-map.mjs"
// Brändi-tuletus SSoT (HARD RULE #5) — bränd-agnostiline, tundmatu → null/"". Storefront
// JsonLdProduct peegeldab sama loogikat (TS). Vt lib/brand-derive.mjs.
import { deriveBrandSlug, deriveBrandName } from "./lib/brand-derive.mjs"
// Kõlblikkus-reegli SSoT (HARD RULE #5) — SAMA reegel kui feed-common collectEligible.
// Avalehe slaider loeb Meili `eligible=true` facetit (ei dubleeri reeglit brauseris). Vt lib/eligibility-core.mjs.
import { isEligible } from "./lib/eligibility-core.mjs"

const DB_URL = process.env.DATABASE_URL || `postgres://xlmarket:${process.env.PGPASSWORD}@localhost:5435/xlmarket`
const MEILI_HOST = process.env.MEILISEARCH_HOST || "http://127.0.0.1:7700"
const MEILI_KEY = process.env.MEILISEARCH_KEY
const INDEX = "products"
const BATCH = 500
// Cache-path env-override (nt kui ../data/feeds pole kirjutatav — Coolify konteiner → /tmp).
const FEED_CACHE_PATH = process.env.FEED_CACHE_PATH || new URL("../data/feeds/vevor-feed-cache.json", import.meta.url)

// EN-MASTER VÄRAV (Tarmo DIRECTIVE 2026-11-20): staging DB-s on title_en_clean/description_en_clean
// koos addMetric-vigadega (Opus-värav 31/100 fail). Vaikimisi (EN_MASTER_INDEX ≠ 'true') EI jõua
// need indeksisse — doc kirjutab tühja → storefront getProductTitle/getProductDescription langeb
// toorele (title_en/description_en), st EN PDP näitab SAMA mis enne (toores). Lipp avatakse alles
// kui EN-masteri Opus-värav läbitud JA Tarmo annab GO.
const EN_MASTER_INDEX = process.env.EN_MASTER_INDEX === "true"
console.log(`🔒 EN_MASTER_INDEX=${EN_MASTER_INDEX ? "true (clean EN indekseeritakse)" : "false (clean EN BLOKEERITUD → toores)"}`)

let feedCacheBySku = null
let feedCacheByUpc = null

async function meili(path, method = "GET", body = null) {
  const opts = { method, headers: { "Authorization": "Bearer " + MEILI_KEY, "Content-Type": "application/json" } }
  if (body) opts.body = JSON.stringify(body)
  const r = await fetch(MEILI_HOST + path, opts)
  const text = await r.text()
  if (!r.ok && r.status !== 202 && r.status !== 201) {
    throw new Error("MeiliSearch " + r.status + " " + method + " " + path + ": " + text.slice(0, 200))
  }
  return text ? JSON.parse(text) : {}
}

async function configureIndex() {
  console.log("⚙️  Seadistan indeksit...")
  // Create index — "already exists" (4xx with 'already_exists' code) is OK,
  // anything else (auth, disk, corrupt) must fail fast so we don't upload
  // 17k docs into a broken index (audit 2026-04-20 C4).
  try {
    await meili("/indexes", "POST", { uid: INDEX, primaryKey: "id" })
  } catch (e) {
    const msg = e && e.message ? String(e.message) : ""
    if (!msg.includes("index_already_exists") && !msg.match(/\b409\b/)) {
      throw e
    }
  }
  // All settings in one call
  await meili("/indexes/" + INDEX + "/settings", "PATCH", {
    // brand_name searchable: peale VEVOR-title-stripi (2026-08-24) "vevor" tekstiotsing
    // EI TOHI enam sõltuda title'st (title on strippitud). Bränd tuleb metadata'st
    // (deriveBrandSlug), on otsitav siin ja filtreeritav filter_tokens'i kaudu. Multi-brand
    // tulevik (Powermat/KraftDele): sama muster, "powermat" otsing leiab ilma title-brändita.
    // morph_et = VIIMANE (madalaim prioriteet): Eesti liitsõna-otsing KIHT 1 (deterministlik
    // morfoloogia, scripts/lib/morph_et.py → metadata.morph_et). Annab liitsõna-teise-poole
    // tabamuse (ahi → elektriahi) ILMA et tõstaks neid üle title/description täppis-tabamuste.
    // title_en_clean/description_en_clean = EN-master puhastatud display-tekst (en-master-backfill).
    // Otsitav samal real toorega (title_en/description_en), et EN-otsing leiaks ka puhastatud sõnastust.
    searchableAttributes: ["title_et", "title_en", "title_en_clean", "brand_name", "description_et", "description_en", "description_en_clean", "categories", "sku", "handle", "morph_et"],
    filterableAttributes: [
      "categories", "category_handles", "subcategory", "price", "in_stock", "archived", "translated", "filter_tokens",
      // Taxonomy v3 SSoT fields (F2.8). See docs/superpowers/specs/2026-04-18-taxonomy-final-design.md §6.
      "taxonomy.l1_slug", "taxonomy.l2_slug", "taxonomy.l3_slug", "taxonomy.ancestors",
      "vertical_slugs",
      // Avalehe slaider (SeasonSpecial asendus): kõlblikkuse-facet + tõeline Omnibus-allahindlus-%.
      "eligible", "discount_pct",
      // Required for exact-match product lookups from the product page API
      // route (getMeiliProductByHandle). Without this, the filter silently
      // fails and breadcrumb candidates collapse to Medusa only — which can
      // return [] for products whose categories are not publicly listed.
      "handle",
      // Lokaliseeritud handle-aliased (handle-lokaliseerimine 2027-01-02): sissetulev
      // /et|/en|/ru lokaliseeritud URL → OR-match (handle = X OR handle_et = X OR ...)
      // getMeiliProductByHandle'is → base handle → getProduct. Filtreeritav (mitte otsitav).
      "handle_et", "handle_en", "handle_ru",
    ],
    // in_stock sortable → kategooria/otsingu-listing saab tõsta väljamüüdud/otsas tooted LÕPPU
    // (sort "in_stock:desc" enne kasutaja-sorti). Väljamüüdud jäävad NÄHTAVAKS (Tarmo soov), aga alla.
    sortableAttributes: ["price", "created_at", "title_en", "in_stock", "discount_pct"],
    displayedAttributes: ["*"],
    rankingRules: ["words", "typo", "proximity", "attribute", "sort", "exactness"],
    typoTolerance: { enabled: true, minWordSizeForTypos: { oneTypo: 4, twoTypos: 8 } },
    // maxValuesPerFacet 500→5000 (2026-12-17): 500 trunkeeris globaalseid facet-päringuid
    // ALFABEETILISELT (sitemap taxonomy.ancestors ~1971, l3_slug ~1667, category_handles ~2000).
    // 5000 katab kogu kataloogi (~2.5× varu). SSoT — sitemap FACET_CAP peab sellega kokku langema.
    faceting: { maxValuesPerFacet: 5000 },
    pagination: { maxTotalHits: 20000 },
  })
  console.log("✅ Seaded konfigureeritud")
}

// Build category ID → ancestor handles map (for adding all ancestor handles to products)
let categoryAncestorMap = {}

// OMNIBUS: product_id → 30-päeva-viitehind sentides (madalaim hind ENNE praeguse
// hinna jõustumist). Täidab buildOmnibusRefMap; transform loeb closure'ist (sama
// muster mis categoryAncestorMap). Sisaldab AINULT tooteid, mille hind on viimase
// 30p jooksul MUUTUNUD — stabiilse hinnaga toode ei ole "alandus" → pole kaardil.
let omnibusRefMap = new Map()

// OMA LADU ENNE DROPSHIPPI (Järk 2c): sku → oma laoseis (xl_stock_cost). Täidab main() enne
// transform'i; oma laoseis > 0 → in_stock jääb true ka churned feed-toote korral (üleelab churni).
// SAMA kaart ka sync-medusa-inventory.mjs-s (own-stock-map.mjs) → saadavus EI lahkne.
let ownStockMap = new Map()

async function buildCategoryAncestorMap(client) {
  console.log("🗂  Laen kategooriapuud...")
  const { rows } = await client.query(
    "SELECT pc.id, pc.handle, pc.name, pc.parent_category_id, tnm.level " +
    "FROM product_category pc " +
    "LEFT JOIN taxonomy_node_meta tnm ON tnm.node_id = pc.id " +
    "WHERE pc.deleted_at IS NULL"
  )
  const byId = {}
  for (const r of rows) byId[r.id] = r

  // For each category, collect all ancestor handles (including self) plus
  // the L1/L2/L3 slug at the corresponding depth (SSoT-registered only).
  for (const r of rows) {
    const handles = []
    const names = []
    const byLevel = { 1: null, 2: null, 3: null }
    let current = r
    while (current) {
      handles.push(current.handle)
      names.push(current.name)
      if (current.level === 1) byLevel[1] = current.handle
      else if (current.level === 2) byLevel[2] = current.handle
      else if (current.level === 3) byLevel[3] = current.handle
      current = current.parent_category_id ? byId[current.parent_category_id] : null
    }
    categoryAncestorMap[r.id] = {
      handles,
      names,
      l1_slug: byLevel[1],
      l2_slug: byLevel[2],
      l3_slug: byLevel[3],
    }
  }
  console.log(`🗂  ${rows.length} kategooriat, ancestor map valmis`)
}

function loadFeedCache() {
  if (feedCacheBySku !== null && feedCacheByUpc !== null) {
    return { bySku: feedCacheBySku, byUpc: feedCacheByUpc }
  }

  feedCacheBySku = {}
  feedCacheByUpc = {}

  try {
    const raw = fs.readFileSync(FEED_CACHE_PATH, "utf8")
    const cache = JSON.parse(raw)
    feedCacheBySku = cache.bySku || {}
    feedCacheByUpc = cache.byUpc || {}
  } catch (error) {
    console.log("⚠️  VEVOR feed cache puudub või on katki, jätkan metadata põhjal")
  }

  return { bySku: feedCacheBySku, byUpc: feedCacheByUpc }
}

// PR #3: derive stock status from VEVOR feed cache (availability + inventoryQuantity)
// Churned-fix (2026-07-22): feed-managed toode, mis KADUS feedist → OOS (dropship'i ei saa
// tarnida kui tarnija ei paku). Loogika = lib/feed-stock.mjs `isOosFromFeed` (jagatud Medusa
// inventory-synciga → üks tõde). Kutsel anname `loadFeedCache().bySku`.

async function fetchProducts(client) {
  console.log("📦 Laen tooteid...")
  const { rows } = await client.query(
    "SELECT p.id, p.title, p.handle, p.description, p.thumbnail, p.status, p.created_at, p.metadata, " +
    "v.sku, COALESCE(pp.amount, 0) as price_cents, " +
    "array_agg(DISTINCT pcp.product_category_id) FILTER (WHERE pcp.product_category_id IS NOT NULL) as category_ids " +
    "FROM product p " +
    "LEFT JOIN product_variant v ON v.product_id = p.id AND v.deleted_at IS NULL " +
    "LEFT JOIN product_variant_price_set pvps ON pvps.variant_id = v.id " +
    "LEFT JOIN price_set ps ON ps.id = pvps.price_set_id " +
    "LEFT JOIN price pp ON pp.price_set_id = ps.id AND pp.currency_code = 'eur' " +
    "LEFT JOIN product_category_product pcp ON pcp.product_id = p.id " +
    // LÜNK 1(b) (2026-09-16): arhiveeritud (feed_status='archived') tooted on nüüd KAASATUD indeksisse
    // (enne välistati). Nad kuvatakse otsingus/listingus VÄLJAMÜÜDUD-sildiga (in_stock=false, archived=true),
    // sorditakse lõppu. Tarmo soov: "toode jääb väljamüüduna nähtavaks, ei kao". Päris-eemaldus alles
    // ~365p pärast (archive-removal-proposals.mjs → soft-delete deleted_at, siis kaob siit filtriga).
    // Ainus välistus siin: deleted_at (soft-delete) + unpublished. Doc-count kasvab ~15.4k → ~18.6k.
    "WHERE p.status = 'published' AND p.deleted_at IS NULL " +
    "GROUP BY p.id, p.title, p.handle, p.description, p.thumbnail, " +
    "p.status, p.created_at, p.metadata, v.sku, pp.amount"
  )
  // Resolve category IDs to handles + ancestor handles + taxonomy L1/L2/L3.
  // If a product sits under multiple leaves, we prefer the deepest L3 (then L2
  // then L1) seen. In practice post-F2.6 cleanup each product hits one branch.
  for (const row of rows) {
    const allHandles = new Set()
    const allNames = new Set()
    let bestL1 = null
    let bestL2 = null
    let bestL3 = null
    for (const catId of (row.category_ids || [])) {
      const ancestor = categoryAncestorMap[catId]
      if (!ancestor) continue
      for (const h of ancestor.handles) allHandles.add(h)
      for (const n of ancestor.names) allNames.add(n)
      if (ancestor.l3_slug && !bestL3) bestL3 = ancestor.l3_slug
      if (ancestor.l2_slug && !bestL2) bestL2 = ancestor.l2_slug
      if (ancestor.l1_slug && !bestL1) bestL1 = ancestor.l1_slug
    }
    row.category_handles = [...allHandles]
    row.categories = [...allNames]
    row.taxonomy = {
      l1_slug: bestL1,
      l2_slug: bestL2,
      l3_slug: bestL3,
      ancestors: [...allHandles],
    }
  }
  console.log("📦 " + rows.length + " toodet")
  return rows
}

function slugify(str) {
  return str.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}


function resolveFeedEntry(row) {
  const cache = loadFeedCache()
  const sku = String(row.sku || "").trim()
  if (sku && cache.bySku?.[sku]) return cache.bySku[sku]
  const upc = String(row.metadata?.vevor_upc || "").trim()
  if (upc && cache.byUpc?.[upc]) return cache.byUpc[upc]
  return null
}

/**
 * OMNIBUS 30-päeva viitehind (EL hinnaalanduse-direktiiv / Eesti THS §14^1).
 *
 * Reegel: hinnaalanduse teatamisel tuleb näidata "eelmine hind" = MADALAIM hind,
 * mida rakendati 30 päeva jooksul ENNE alanduse jõustumist. Seega:
 *   omnibus_ref = min(amount) price_history's, aknas [now-30d .. hetk enne praeguse
 *                 hinna jõustumist].
 *
 * cur_amount   = viimane (praegune aktiivne) price_history amount toote kohta.
 * prior_until  = viimane hetk, mil hind ERINES praegusest (= praeguse hinna-ajastu
 *                algusest vahetult enne). NULL kui hind pole 30p jooksul muutunud
 *                → toode EI ole "alanduses" → jäetakse tulemist välja → transform
 *                ei emiteeri sale_price/omnibus_ref_price → storefront ei näita
 *                läbikriipsutust. Nii ei teki fiktiivseid soodustusi.
 *
 * NB: seed-only ajalooga (üks rida/toode) prior_until=NULL kõigil → 0 toodet. Kell
 * hakkab tiksuma alles päevaste reprice-jooksudega (iga tõeline alandus → uus rida).
 */
async function buildOmnibusRefMap(client) {
  console.log("💶 Arvutan Omnibus 30p-viitehinnad (price_history)...")
  const { rows } = await client.query(
    `WITH recent AS (
       SELECT product_id, amount, changed_at,
              first_value(amount) OVER (
                PARTITION BY product_id ORDER BY changed_at DESC, id DESC
              ) AS cur_amount
         FROM price_history
        WHERE currency_code = 'eur'
          AND changed_at >= now() - interval '30 days'
     ),
     lastchg AS (
       SELECT product_id,
              max(changed_at) FILTER (WHERE amount <> cur_amount) AS prior_until
         FROM recent
        GROUP BY product_id
     )
     SELECT r.product_id, min(r.amount)::bigint AS ref_cents
       FROM recent r
       JOIN lastchg l ON l.product_id = r.product_id
      WHERE l.prior_until IS NOT NULL
        AND r.changed_at <= l.prior_until
      GROUP BY r.product_id`
  )
  omnibusRefMap = new Map()
  for (const r of rows) omnibusRefMap.set(r.product_id, Number(r.ref_cents))
  console.log("💶 " + omnibusRefMap.size + " toodet aktiivse alandusega (Omnibus-viide)")
}

function transform(row) {
  const meta = row.metadata || {}
  const categoryHandles = [...(row.category_handles || [])]
  const feedEntry = resolveFeedEntry(row)
  
  // Extract ALL levels from vevor_product_type and add as category_handles
  const productType = meta.vevor_product_type || ''
  const parts = productType.split('>').map(s => s.trim()).filter(Boolean)
  let subcategory = ''
  for (let i = 0; i < parts.length; i++) {
    const slug = slugify(parts[i])
    if (slug && !categoryHandles.includes(slug)) categoryHandles.push(slug)
    if (i === 1) subcategory = parts[i]
  }
  
  const cleanDesc = (row.description || '').replace(/<[^>]*>/g, ' ').slice(0, 2000)

  // title_en = always the original English title
  // title_et = Estonian translation (stored in metadata after translate scripts run)
  const title_en = meta.original_title || (meta.translated ? '' : row.title) || ''
  const title_et = meta.translated ? (meta.title_et || row.title) : (meta.title_et || '')
  const description_en = meta.original_description || (meta.translated ? '' : cleanDesc) || ''
  const description_et = meta.translated ? (meta.description_et || cleanDesc) : (meta.description_et || '')

  // Adaptive filter tokens — spec extraction + per-category profile (F6).
  // Profile matching walks L2 first, then L1, then falls back to `_fallback`.
  const specs = extractSpecs(feedEntry, { ...meta, dimensions: meta?.dimensions ?? feedEntry?.dimensions })
  const profileKeys = [
    row.taxonomy?.l2_slug,
    row.taxonomy?.l1_slug,
  ].filter(Boolean)
  const filter_tokens = generateFilterTokens(specs, profileKeys)

  // Brändi-token (esilehe brand-carousel + otsingu brand-filter, cms/brands.yaml).
  // Tuletus: multi-feed source → supplier_sku prefix → VEVOR metadata fallback.
  const brandSlug = deriveBrandSlug(meta)
  if (brandSlug) filter_tokens.push(`brand:${brandSlug}`)
  // Bränd otsitava väljana (searchableAttributes: brand_name). Peale title-stripi on see
  // AINUS koht kust "vevor" tekstiotsing tuleb (title ei sisalda enam brändi).
  const brandName = deriveBrandName(meta)

  const doc = {
    id: row.id,
    title: row.title || '',        // display field (current active title)
    title_en,                       // search: English (toores feed-title)
    // EN-master puhastatud väljad (en-master-backfill): display-kvaliteet EN-locale'is.
    // Storefront getProductTitle/getProductDescription eelistab neid toorele. Tühi string
    // kuni backfill jõuab tooteni (fallback toorele storefront'is). Otsitav (searchableAttributes).
    // VÄRAV: kuni EN_MASTER_INDEX pole 'true', kirjuta '' (vigased addMetric-cleanid EI jõua indeksisse).
    title_en_clean: EN_MASTER_INDEX ? (meta.title_en_clean || '') : '',
    title_et,                       // search: Estonian
    // future: title_ru, title_fi — same pattern
    description_en_clean: EN_MASTER_INDEX ? (meta.description_en_clean || '') : '',
    morph_et: meta.morph_et || '',  // search: Eesti liitsõna KIHT 1 (lemma+komponendid; madal prio)
    brand: brandSlug || '',         // slug (filter/URL)
    brand_name: brandName,          // search: bränd (nt "VEVOR") — sõltumatu title'st
    handle: row.handle || '',
    // Lokaliseeritud handle-aliased (handle-lokaliseerimine 2027-01-02). metadata.handle_<loc>
    // on külmutatud (pipeline-localized-handles.mjs, üks kord). Filtreeritav → sissetulev
    // lokaliseeritud URL OR-match'ib base handle'i. Tühi kuni backfill jõuab tooteni.
    handle_et: meta.handle_et || '',
    handle_en: meta.handle_en || '',
    handle_ru: meta.handle_ru || '',
    description: cleanDesc,
    description_en,
    description_et,
    thumbnail: row.thumbnail || '',
    // Hover-pildivahetus (VEVOR-stiil): gallery_images[0] = TEINE pilt (≠ thumbnail).
    // Kaart näitab hover'il seda; tühi gallery (5%) → null → kaart ei vaheta.
    hover_image: (Array.isArray(meta.gallery_images) && typeof meta.gallery_images[0] === 'string' && meta.gallery_images[0])
      ? meta.gallery_images[0].replace(/\/goods_img-/, '/original_img-')
      : null,
    sku: row.sku || '',
    price: row.price_cents ? Math.round(row.price_cents) / 100 : 0,
    categories: row.categories || [],
    category_handles: categoryHandles,
    subcategory: subcategory,
    filter_tokens,
    specs,
    compare_specs: meta.specs || null,
    in_stock: !isOosFromFeed(row.sku, meta, loadFeedCache().bySku, undefined, ownStockMap.get(String(row.sku || '').trim()) || 0),
    // ERISTUS (LÜNK 1b): archived=true → "Väljamüüdud" (feed'ist lõplikult kadunud, ~90p+); archived=false
    // + in_stock=false → "Ajutiselt otsas" (missing/churned, võib tagasi tulla). Storefront-badge loeb neid.
    archived: meta.feed_status === "archived",
    translated: meta.translated === true,
    created_at: Math.floor(new Date(row.created_at).getTime() / 1000),
    // Taxonomy v3 SSoT fields (F2.8). vertical_slugs populated by F4 materializer.
    taxonomy: row.taxonomy || { l1_slug: null, l2_slug: null, l3_slug: null, ancestors: [] },
    vertical_slugs: [],
    // KÕLBLIKKUS (avalehe slaider): SAMA SSoT-reegel kui feed-common (laos+hind+ET+pilt).
    // Slaider filtreerib Meili's `eligible=true` → ei dubleeri reeglit brauseris (HARD RULE #5).
    // Allikas = TOORED metadata ET-väljad (nagu feed: tõlkimata toode → eligible=false).
    eligible: isEligible({
      inStock: !isOosFromFeed(row.sku, meta, loadFeedCache().bySku, undefined, ownStockMap.get(String(row.sku || '').trim()) || 0),
      priceCents: row.price_cents,
      titleEt: meta.title_et,
      descEt: meta.description_et,
      thumbnail: row.thumbnail,
    }),
    // ALLAHINDLUS-%: AINULT tõelisest 30p Omnibus-viitehinnast (allpool). Vaikimisi 0
    // (ei mingit kõvakodeeritud/fiktiivset %). Slaider sordib discount_pct:desc "suurima
    // allahindlusega" valikuks; 0 → % ei kuvata.
    discount_pct: 0,
  }

  // OMNIBUS: emiteeri sale_price + omnibus_ref_price AINULT kui toode on tõelises
  // aktiivses alanduses (30p-viitehind > praegune hind). Storefront (map-meili-hit.ts
  // omnibusValid, product/[handle]/route.ts omnibusOkD) näitab läbikriipsutust ainult
  // siis kui sale_price < omnibus_ref_price. Mõlemad väljad korraga või kumbki ei.
  const refCents = omnibusRefMap.get(row.id)
  if (refCents != null && row.price_cents && refCents > row.price_cents) {
    doc.sale_price = Math.round(row.price_cents) / 100
    doc.omnibus_ref_price = Math.round(refCents) / 100
    // Allahindlus-% TÕELISEST viitehinnast (30p madalaim > praegune). Slaider loeb seda.
    doc.discount_pct = Math.round(((refCents - row.price_cents) / refCents) * 100)
  }

  return doc
}

async function indexDocs(docs) {
  console.log("🔄 Indekseerin " + docs.length + " toodet...")
  for (let i = 0; i < docs.length; i += BATCH) {
    const batch = docs.slice(i, i + BATCH)
    await meili("/indexes/" + INDEX + "/documents", "POST", batch)
    process.stdout.write("  " + Math.min(i + BATCH, docs.length) + "/" + docs.length + "\r")
  }
  console.log("\n✅ Saadetud")
}

async function waitDone() {
  process.stdout.write("⏳ Ootan indekseerimist...")
  for (;;) {
    const t = await meili("/tasks?statuses=enqueued,processing&limit=1")
    if (t.results.length === 0) break
    process.stdout.write(".")
    await new Promise(r => setTimeout(r, 1000))
  }
  console.log(" valmis!")
}

// DELETE-BATCH SAMM (2026-07-23, uuend. 2026-09-16): index-meilisearch on upsert-only (addDocuments) —
// DB-st soft-kustutatud (deleted_at) või unpublished tooted JÄID indeksisse (fetchProducts filtreerib
// nad upsertist välja, aga vana doc jääb alles). See samm koristab: kõik Meili doc-id-d, mida upsertitud
// `keepIds`-komplektis EI OLE, on aegunud → delete-batch. keepIds = fetchProducts'i tulem (published +
// ¬deleted). NB: arhiveeritud (feed_status='archived') EI ole enam aegunud — nad on keepIds'is (LÜNK 1b),
// jäävad indeksisse väljamüüdud-sildiga; kaovad alles ~365p soft-delete'il (deleted_at → väljub keepIds'ist).
async function fetchAllMeiliIds() {
  const ids = []
  const PAGE = 10000
  for (let offset = 0; ; offset += PAGE) {
    const res = await meili("/indexes/" + INDEX + "/documents?fields=id&limit=" + PAGE + "&offset=" + offset)
    const results = res.results || []
    for (const d of results) ids.push(d.id)
    if (results.length < PAGE) break
  }
  return ids
}

async function pruneStale(keepIds) {
  console.log("🧹 Otsin aegunud dokumente (arhiveeritud/kustutatud/unpublished)...")
  const keep = keepIds instanceof Set ? keepIds : new Set(keepIds)
  const allIds = await fetchAllMeiliIds()
  const stale = allIds.filter(id => !keep.has(id))
  if (stale.length === 0) {
    console.log("🧹 Aegunud dokumente ei ole (indeks juba puhas).")
    return 0
  }
  console.log("🧹 Kustutan " + stale.length + " aegunud dokumenti indeksist...")
  for (let i = 0; i < stale.length; i += BATCH) {
    await meili("/indexes/" + INDEX + "/documents/delete-batch", "POST", stale.slice(i, i + BATCH))
  }
  await waitDone()
  console.log("🧹 Kustutatud: " + stale.length + " aegunud dokumenti.")
  return stale.length
}

// SAFETY-VÄRAV (2026-07-23): reindeks ilma feed-cache'ita OOS'is churned-loogika kaudu MITTE ühtki
// (isOosFromFeed tagastab tühja cache'i puhul false) → KÕIK tooted in_stock=true → vaikne revert.
// 2026-07-22 juhtum: konteineri /data-volume tühi → 3 reindeksit → OOS 6420 → 0. Parem katkestada
// VALJULT kui vaikselt kõik laos-tada. Override: ALLOW_EMPTY_FEED_CACHE=1 (esmakäivitus / teadlik test).
function preflightFeedCache() {
  if (process.env.ALLOW_EMPTY_FEED_CACHE === "1") {
    console.warn("⚠️  ALLOW_EMPTY_FEED_CACHE=1 — luban tühja feed-cache'i (kõik jäävad laos). Ainult esmakäivitus/test.")
    return
  }
  const { bySku } = loadFeedCache()
  const n = bySku ? Object.keys(bySku).length : 0
  if (n === 0) {
    console.error("❌ ABORT: feed-cache tühi/puudub (" + String(FEED_CACHE_PATH) + ").")
    console.error("   Reindeks ilma cache'ita määraks KÕIK tooted in_stock=true (churned→OOS revert).")
    console.error("   Paranda: värskenda cache (scripts/refresh-feed-cache.sh) VÕI sea ALLOW_EMPTY_FEED_CACHE=1 kui tõesti soovid.")
    process.exit(2)
  }
  console.log("✓ feed-cache OK (" + n + " SKU) — churned→OOS aktiivne.")
}

async function main() {
  const t0 = Date.now()
  preflightFeedCache()
  const client = new pg.Client({ connectionString: DB_URL })
  await client.connect()
  try {
    await configureIndex()
    await buildCategoryAncestorMap(client)
    await buildOmnibusRefMap(client)
    ownStockMap = await loadOwnStockMap(client)
    if (ownStockMap.size) console.log("📦 " + ownStockMap.size + " SKU oma laos (oma enne dropshippi — üleelab feed-churni)")
    const rows = await fetchProducts(client)
    const docs = rows.map(transform)
    await indexDocs(docs)
    await waitDone()
    // Korista aegunud: upsert lisas/uuendas `docs`, aga ei kustuta vanu. keepIds = elus tooted.
    const keepIds = new Set(docs.map(d => d.id))
    await pruneStale(keepIds)
    const stats = await meili("/indexes/" + INDEX + "/stats")
    console.log("📊 Indeks: " + stats.numberOfDocuments + " dokumenti (oodatud: " + keepIds.size + ")")
    // ISEKOHANDUV verifikatsioon: võrdle Meili doc-count'i ELUSATE toodete arvuga (keepIds =
    // fetchProducts tulem = DB published/¬deleted, ARHIVEERITUD KAASA). Peavad kokku langema. EI kasuta
    // fikseeritud läve (nt 15000) — see lõheneb iga kord kui kataloog kahaneb (archive) või kasvab.
    // keepIds.size = ainus tõde "mitu dokki PEAB olema". EXPECTED_DOCS = masinloetav rida
    // refresh-feed-cache.sh lõpp-värava jaoks (isekohanduv, mitte fikseeritud arv).
    console.log("EXPECTED_DOCS=" + keepIds.size)
    if (stats.numberOfDocuments !== keepIds.size) {
      console.warn("⚠️  Doc-count EI ÜHTI elusate toodete arvuga (" + stats.numberOfDocuments + " ≠ " + keepIds.size + ") — kontrolli indeksit.")
    }
    console.log("⏱  " + ((Date.now() - t0) / 1000).toFixed(1) + "s")
  } finally { await client.end() }
}

main().catch(e => { console.error("❌", e.message); process.exit(1) })
