// feed-stock.mjs — ÜKS saadavuse-tõde VEVOR-feedist (churned/OOS otsus).
//
// MIKS JAGATUD (2026-07-23): saadavusel oli KAKS lahknevat tõe-allikat — kategooria-kaart
// luges Meili `in_stock` (õige "Otsas"), aga tooteleht + ostukorv lugesid Medusa dummy
// inventory=100 (vale "Laos" + ostunupp) → klient sai osta tarnimatu churned toote.
// Parandus = KAKS projektsiooni, ÜKS otsus: seesama `isOosFromFeed` juhib nii Meili
// `in_stock` (index-meilisearch.mjs) KUI Medusa `stocked_quantity` (sync-medusa-inventory.mjs).
// Definitsioon EI TOHI enam lahkneda — mõlemad impordivad siit.
//
// Otsus on PUHAS: kutsuja laeb ise cache'i (bySku) ja annab edasi → mälu-jaotus jääb kutsujale,
// loogika jääb siia. `bySku` = feed-cache `bySku` map (SKU → { availability, inventoryQuantity }).
//
// 🛡 TURVAPUHVER (Tarmo 2026-12-19, N=2): feedi ja poe vahel on ~4h viide → feed võib näidata
// 2 tükki, aga selle akna sees ostab 2 klienti → ülemüük (tarnimatu tellimus). Puhver RESERVEERIB
// N tükki igal real: müüdav kogus = max(0, floor(feed_qty) − N), "otsas" kui floor(feed_qty) ≤ N.
// Allikas = env `STOCK_SAFETY_BUFFER` (üks tõde, konteineris; HARD RULE #12 log+Telegram). Puudub/0
// → N=0 → endine käitumine muutumatult (tagasi-ühilduv). Platshoidja-100 tee (ainult boolean-in-stock
// ILMA numbrilise koguseta) jääb puutumata — puhver on mõttetu päris-koguseta.
// PER-TARNIJA puhver (config/suppliers.yaml) = osa OOTEL tarnija-identiteedi migratsioonist; täna
// globaalne (üks aktiivne tarnija). Vt reports/vevor-hardcode-audit-2026-12-19.md.

/** Loeb turvapuhvri env-ist (STOCK_SAFETY_BUFFER). Vigane/puuduv → 0 (tagasi-ühilduv). */
export function stockBuffer() {
  const n = Math.floor(Number(process.env.STOCK_SAFETY_BUFFER))
  return Number.isFinite(n) && n > 0 ? n : 0
}

/**
 * Kas toode on feedi järgi OTSAS (out of stock)?
 * @param {string} sku          variandi SKU
 * @param {object} meta         product.metadata (vevor_sku churned-tuvastuseks)
 * @param {object} bySku        feed-cache bySku map
 * @param {number} [buffer]     turvapuhver (reserveeri N tükki); vaikimisi env STOCK_SAFETY_BUFFER
 * @returns {boolean}           true = OOS (Meili in_stock=false / Medusa stocked=0)
 */
export function isOosFromFeed(sku, meta, bySku, buffer = stockBuffer(), ownQty = 0) {
  if (!sku) return false
  // 📦 OMA LADU ENNE DROPSHIPPI (Järk 2c): oma laoseis > 0 → EI ole kunagi otsas, ka kui feed
  // churnis toote (tarnija lõpetas). Toode jääb müüki kuni oma laoseis > 0. ownQty=0 (vaikimisi) →
  // endine käitumine muutumatult (tagasi-ühilduv). Oma-lao kaart laeb kutsuja (sünk-skript).
  if (Number(ownQty) > 0) return false
  // SAFETY-GUARD: tühi/puuduv cache → ÄRA OOS'i kõike (churned-loogika vajab TÖÖTAVAT cache't).
  // Ilma selleta: cache puudub → iga toode "pole feedis" → kõik OOS. Tühi → vana ohutu (laos).
  if (!bySku || Object.keys(bySku).length === 0) return false
  const entry = bySku[String(sku).trim()]
  if (entry) {
    // Feedis OLEMAS: austa feedi enda saadavust (feed võib toote OOS-iks märkida ka kohalolles).
    if (entry.availability && entry.availability !== "in stock") return true
    // TURVAPUHVER: floor(kogus) ≤ N → otsas (reserveeri N). buffer=0 → ≤0 ≡ endine ===0 (tagasi-ühilduv).
    if (Math.floor(entry.inventoryQuantity || 0) <= buffer) return true
    return false
  }
  // POLE feedis: churned dropship → OOS AINULT kui feed-managed (variant-sku === vevor_sku).
  // Custom/Outlet (sku ≠ vevor_sku) → jäta saadavaks (pole feedi-juhitud).
  const vevorSku = meta && meta.vevor_sku ? String(meta.vevor_sku).trim() : null
  return vevorSku && vevorSku === String(sku).trim() ? true : false
}

/**
 * Mitu tükki `stocked_quantity`'ks panna (Medusa inventory_level).
 *
 * ÜKS TRANSFORM (HARD RULE #5): sama funktsiooni kutsuvad NII backfill/öine reconcile
 * (sync-medusa-inventory.mjs) KUI sünni-hook (import-new-drafts.mjs) — kogus EI lahkne.
 *
 * REEGEL (Tarmo 2026-12-10): feed annab PÄRIS koguse → kasuta seda; 100 AINULT siis, kui
 * feed annab ainult in_stock jah/ei (ilma numbrilise koguseta). OOS/churned → 0.
 *   - OOS (isOosFromFeed) ...................... 0   (ÜKS saadavuse-tõde, ei lahkne)
 *   - in-stock + numbriline inventoryQuantity .. see number (floor)
 *   - in-stock + ainult boolean (qty puudub) ... defaultInStock (100 platshoidja)
 *
 * @param {string} sku
 * @param {object} meta             product.metadata (vevor_sku churned-tuvastuseks)
 * @param {object} bySku            feed-cache bySku map
 * @param {{defaultInStock?:number, buffer?:number, ownQty?:number}} [opts]  buffer = reserveeri N (vaik: env STOCK_SAFETY_BUFFER); ownQty = oma laoseis (Järk 2c)
 * @returns {number} mittenegatiivne täisarv
 */
export function deriveStockedQty(sku, meta, bySku, { defaultInStock = 100, buffer = stockBuffer(), ownQty = 0 } = {}) {
  const own = Math.max(0, Math.floor(Number(ownQty) || 0))
  // 📦 Feed otsas/churned (PUHAS feed-otsus, ilma omata) → müügiks jääb AINULT oma laoseis (Järk 2c).
  // own=0 (vaikimisi) → 0 nagu enne (tagasi-ühilduv).
  if (isOosFromFeed(sku, meta, bySku, buffer)) return own
  const entry = bySku ? bySku[String(sku).trim()] : null
  const q = entry ? Number(entry.inventoryQuantity) : NaN
  // PÄRIS kogus feedist (number > 0) → kasuta seda MIINUS turvapuhver (isOos tagas juba 0, kui ≤N →
  // siin floor(q) > N → floor(q)−N ≥ 1). Muidu platshoidja (boolean-in-stock, puhver mõttetu).
  // Feed laos → feed-kogus katab (dropship); oma laoseis ei liideta peale (müük langetab oma ladu eraldi).
  if (Number.isFinite(q) && q > 0) return Math.max(0, Math.floor(q) - buffer)
  return Math.max(0, Math.floor(defaultInStock))
}
