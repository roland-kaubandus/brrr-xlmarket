#!/usr/bin/env node
// sync-medusa-inventory.mjs — Medusa `stocked_quantity` ← feed-tõde + PUUDUVA level'i ise-tervendus.
//
// MIKS (2026-07-23, launch-blokeerija): kaks tõe-allikat lahknesid — kategooria luges Meili
// `in_stock` ("Otsas"), aga OSTUKORV/CHECKOUT luges Medusa inventory'd. KÕIGIL variantidel
// `manage_inventory=true` + `allow_backorder=false`, AGA `stocked_quantity=100` dummy → Medusa
// EI blokeerinud churned toodet → klient sai osta tarnimatu dropshipi. Fix: churned/OOS → 0
// → Medusa BLOKEERIB add-to-cart + checkout SERVERIPOOLEL (ka otse-API-kutse, mitte ainult UI).
//
// MIKS (2026-12-10, teine launch-blokeerija — "Toote lisamine ebaõnnestus"): aprilli backfill
// lõi inventory_level AINULT tollastele toodetele; HOOK puudus (HARD RULE #5 rikkumine) → iga
// hiljem imporditud toode sai inventory_item ILMA level'ita. Varasem päring tegi `JOIN
// inventory_level` (INNER) → level'ita tooted olid SELLE skriptile NÄHTAMATUD → jäid igavesti
// level'ita → cart add-line-item → HTTP 400 "Sales channel ... is not associated with any stock
// location for variant" → tooted praktikas ostmatud. Fix: LEFT JOIN + loo puuduv level siinsamas.
// See sama jooks (execute) = ka ühekordne BACKFILL (vt scripts/backfill-inventory-levels.sh).
//
// ÜKS TÕDE: kasutab SAMA `isOosFromFeed` + `deriveStockedQty` otsust mis Meili-indekseerija ja
// sünni-hook import-new-drafts.mjs (lib/feed-stock.mjs). Meili `in_stock` ja Medusa
// `stocked_quantity` = KAKS projektsiooni, ÜKS otsus → ei lahkne.
//
// SKOOP: feed-managed AINULT (variant.sku === metadata.vevor_sku). Custom/Outlet puutumata.
//   puuduv level              → LOO (stocked = deriveStockedQty: feed-kogus või 0)   [UUS 2026-12-10]
//   churned/OOS + praegu >0    → stocked_quantity = 0            (blokeeri)
//   in-feed    + praegu = 0    → stocked_quantity = deriveStockedQty (feed-kogus)     (tagasitulek)
// Muu (juba õige) → ei puuduta.
//
// KOGUS (Tarmo 2026-12-10): feed annab PÄRIS koguse → kasuta seda; 100 ainult kui feed annab
// ainult in_stock jah/ei. Loogika = lib/feed-stock.mjs#deriveStockedQty (üks transform).
//
// KÄIVITUS: `node sync-medusa-inventory.mjs [--dry-run]`. Jookseb refresh-feed-cache.sh sammuna.
//   UNDO_FILE=/path.txt → kirjutab LOODUD level-id'd sinna (backfill-i undo jaoks).
import pg from "pg"
import fs from "fs"
import { isOosFromFeed, deriveStockedQty } from "./lib/feed-stock.mjs"
import { loadOwnStockMap } from "./lib/own-stock-map.mjs"

const DRY = process.argv.includes("--dry-run")
const DEFAULT_INSTOCK = Number(process.env.INSTOCK_QTY || 100)   // platshoidja AINULT boolean-in-stock jaoks
const UNDO_FILE = process.env.UNDO_FILE || null
const RUN_TAG = new Date().toISOString()
const DB_URL = process.env.DATABASE_URL || `postgres://xlmarket:${process.env.PGPASSWORD}@localhost:5435/xlmarket`
const FEED_CACHE_PATH = process.env.FEED_CACHE_PATH || new URL("../data/feeds/vevor-feed-cache.json", import.meta.url)

// ── ULID (Crockford base32, 26 märki) — sama kuju mis Medusa `ilev_` id-d ──
const CROCK = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
function ulid() {
  let ts = Date.now()
  const t = new Array(10)
  for (let i = 9; i >= 0; i--) { t[i] = CROCK[ts % 32]; ts = Math.floor(ts / 32) }
  let r = ""
  for (let i = 0; i < 16; i++) r += CROCK[Math.floor(Math.random() * 32)]
  return t.join("") + r
}
const levId = () => "ilev_" + ulid()
const rawNum = (n) => JSON.stringify({ value: String(n), precision: 20 })

function loadBySku() {
  try { return JSON.parse(fs.readFileSync(FEED_CACHE_PATH, "utf8")).bySku || {} }
  catch { return {} }
}

const bySku = loadBySku()
const cacheSize = Object.keys(bySku).length
// PREFLIGHT: tühi/puuduv cache → KATKESTA. Ilma selleta oleks isOosFromFeed=false kõigile →
// see EI zero'iks kedagi valesti (ohutu suund), aga töö oleks mõttetu — parem valjult katkeda,
// et mitte peita katkist cache-teed (sama muster mis index-meilisearch preflightFeedCache).
if (cacheSize === 0 && process.env.ALLOW_EMPTY_FEED_CACHE !== "1") {
  console.error("❌ feed-cache TÜHI/puudub (" + FEED_CACHE_PATH + ") — katkestan. Override: ALLOW_EMPTY_FEED_CACHE=1")
  process.exit(2)
}
console.log(`📦 feed-cache: ${cacheSize} SKU · ${DRY ? "DRY-RUN" : "EXECUTE"} · default-instock=${DEFAULT_INSTOCK}`)

const c = new pg.Client({ connectionString: DB_URL })
await c.connect()

// 📦 OMA LADU ENNE DROPSHIPPI (Järk 2c): oma laoseis (xl_stock_cost) → churned/OOS feed-toode
// jääb müüki kuni oma laoseis > 0. Kaart laetud ÜKS kord; sama kaart ka index-meilisearch.mjs-s.
const ownMap = await loadOwnStockMap(c)
if (ownMap.size) console.log(`📦 oma-lao kaart: ${ownMap.size} SKU (oma enne dropshippi)`)

// Ladu-asukoht (peab olema seotud müügikanaliga — cart loeb selle kaudu).
// HARD #14: mitme lao korral vali env SITE_WAREHOUSE_LOCATION_ID järgi (site-profiili ladu).
// Täna 1 ladu → env tühi → vana käitumine (ainus lokatsioon). Inert-safe, 0 käitumise-muutust.
const { rows: locs } = await c.query(`SELECT id FROM stock_location WHERE deleted_at IS NULL`)
const PREF_LOC = (process.env.SITE_WAREHOUSE_LOCATION_ID || "").trim()
let LOCATION_ID
if (PREF_LOC && locs.some((r) => r.id === PREF_LOC)) {
  LOCATION_ID = PREF_LOC
} else if (locs.length === 1) {
  LOCATION_ID = locs[0].id
} else {
  console.error(`❌ ${locs.length} stock_location'i ja SITE_WAREHOUSE_LOCATION_ID ei lahenda üheselt — katkestan (level-loomine vajab üht asukohta)`)
  await c.end(); process.exit(2)
}

// Feed-managed variandid + praegune level (LEFT JOIN → level'ita tooted TULEVAD KAASA).
// CREATE-tee katab published+draft (draft saab level'i ENNE avaldamist → avaldamis-auku pole);
// churn/restore (koguse-muutus) jääb AINULT published'ile (draft'i kogust ei puutu).
const { rows } = await c.query(`
  SELECT v.sku, ii.id AS inventory_item_id, il.id AS level_id, il.stocked_quantity,
         p.status AS status, p.metadata AS meta
  FROM product_variant v
  JOIN product p ON p.id = v.product_id AND p.deleted_at IS NULL
  JOIN product_variant_inventory_item pvii ON pvii.variant_id = v.id
  JOIN inventory_item ii ON ii.id = pvii.inventory_item_id AND ii.deleted_at IS NULL
  LEFT JOIN inventory_level il ON il.inventory_item_id = ii.id AND il.deleted_at IS NULL
  WHERE v.deleted_at IS NULL AND p.status IN ('published','draft')
`)

const toCreate = []   // level puudub → loo
const toSet = []      // level olemas + published + cur != target → sea target (0 / feed-kogus / oma laoseis)
let skipCustom = 0, alreadyOk = 0, ownSurvive = 0
for (const r of rows) {
  const meta = r.meta || {}
  const vevorSku = meta.vevor_sku ? String(meta.vevor_sku).trim() : null
  const feedManaged = vevorSku && r.sku && vevorSku === String(r.sku).trim()
  if (!feedManaged) { skipCustom++; continue }   // custom/Outlet → puutumata
  const ownQty = ownMap.get(String(r.sku).trim()) || 0
  if (!r.level_id) {
    // Puuduv level: loo feed-koguse (või oma laoseisu kui churned, või 0) alusel — ka draft'ile.
    toCreate.push({ ...r, qty: deriveStockedQty(r.sku, meta, bySku, { defaultInStock: DEFAULT_INSTOCK, ownQty }) })
    continue
  }
  if (r.status !== "published") { alreadyOk++; continue }   // draft koguse-muutust ei puutu
  const cur = Number(r.stocked_quantity)
  // target = ÜKS otsus (feed-tõde + oma laoseis): churned/OOS → oma laoseis (0 kui pole), in-feed → feed-kogus.
  const target = deriveStockedQty(r.sku, meta, bySku, { defaultInStock: DEFAULT_INSTOCK, ownQty })
  if (ownQty > 0 && isOosFromFeed(r.sku, meta, bySku) && target > 0) ownSurvive++
  if (cur !== target) toSet.push({ ...r, qty: target })
  else alreadyOk++
}

console.log(`  feed-managed: ${rows.length - skipCustom} · custom vahele: ${skipCustom}`)
console.log(`  → LOO puuduv level: ${toCreate.length}  (neist 0-kogusega: ${toCreate.filter(r => r.qty === 0).length})`)
console.log(`  → SEA target (churn→0/oma, tagasitulek→feed): ${toSet.length}  (neist 0: ${toSet.filter(r => r.qty === 0).length})`)
console.log(`  → oma-lao üleelab feed-churni (churned aga oma>0): ${ownSurvive}`)
console.log(`  muutmata (juba õige): ${alreadyOk}`)

if (DRY) {
  console.log("DRY-RUN — ei kirjutanud. Näidised LOO (kuni 5):")
  for (const r of toCreate.slice(0, 5)) console.log(`    ${r.sku}: (level puudub) → ${r.qty}`)
  console.log("Näidised SEA (kuni 8):")
  for (const r of toSet.slice(0, 8)) console.log(`    ${r.sku}: ${r.stocked_quantity} → ${r.qty}`)
  await c.end()
  process.exit(0)
}

async function bulkSet(list, fixedQty) {
  const CH = 2000
  for (let i = 0; i < list.length; i += CH) {
    const slice = list.slice(i, i + CH)
    if (fixedQty !== undefined) {
      await c.query(
        `UPDATE inventory_level SET stocked_quantity=$2, raw_stocked_quantity=$3::jsonb, updated_at=now()
         WHERE inventory_item_id = ANY($1::text[])`,
        [slice.map(r => r.inventory_item_id), fixedQty, rawNum(fixedQty)]
      )
    } else {
      // per-rea kogus (restore feed-kogusele)
      for (const r of slice) {
        await c.query(
          `UPDATE inventory_level SET stocked_quantity=$2, raw_stocked_quantity=$3::jsonb, updated_at=now()
           WHERE inventory_item_id=$1`,
          [r.inventory_item_id, r.qty, rawNum(r.qty)]
        )
      }
    }
  }
}

// ── LOO puuduvad level'id (chunk multi-VALUES INSERT) ──
const createdIds = []
async function bulkCreate(list) {
  const CH = 500
  for (let i = 0; i < list.length; i += CH) {
    const slice = list.slice(i, i + CH)
    const vals = []
    const params = []
    let n = 1
    for (const r of slice) {
      const id = levId()
      createdIds.push(id)
      // id, inv_item, location, stocked, reserved, incoming, metadata, raw_stocked, raw_reserved, raw_incoming
      vals.push(`($${n++},now(),now(),$${n++},$${n++},$${n++},0,0,$${n++}::jsonb,$${n++}::jsonb,$${n++}::jsonb,$${n++}::jsonb)`)
      params.push(id, r.inventory_item_id, LOCATION_ID, r.qty,
        JSON.stringify({ source: "inventory-level-autofill", run: RUN_TAG }),
        rawNum(r.qty), rawNum(0), rawNum(0))
    }
    await c.query(
      `INSERT INTO inventory_level
         (id, created_at, updated_at, inventory_item_id, location_id, stocked_quantity,
          reserved_quantity, incoming_quantity, metadata, raw_stocked_quantity,
          raw_reserved_quantity, raw_incoming_quantity)
       VALUES ${vals.join(",")}
       ON CONFLICT DO NOTHING`,
      params
    )
  }
}

await bulkCreate(toCreate)
await bulkSet(toSet)
if (UNDO_FILE && createdIds.length) {
  fs.writeFileSync(UNDO_FILE, createdIds.join("\n") + "\n")
  console.log(`  undo: ${createdIds.length} loodud level-id → ${UNDO_FILE}`)
}
console.log(`✅ Loodud: ${createdIds.length} · sea target: ${toSet.length} (oma üleelab churni: ${ownSurvive})`)
await c.end()
