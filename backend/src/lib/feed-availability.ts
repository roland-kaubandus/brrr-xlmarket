/**
 * backend/src/lib/feed-availability.ts — VEVOR-feedi saadavuse-otsus SRC-poolel (Järk 2c oversell-värav).
 *
 * ⚠️ SSoT-PÄRITOLU: loogika on 1:1 port `backend/scripts/lib/feed-stock.mjs#isOosFromFeed`-ist.
 * Scripts (.mjs) EI OLE src-ist imporditav (eri build/runtime — vt stock-notify kommentaar), seega
 * duplikaat on paratamatu. KUI feed-stock.mjs saadavuse-reegel muutub, UUENDA SIIN KA (sama transform).
 * Testid (staging-smoke KOOD) loevad mõlema allika regexiga, et hoida neid sünkroonis.
 *
 * MIKS src-pool vajab seda: ostukorv-lisamise oversell-värav (line-items-locked route) peab teadma,
 * kas SKU on "oma-ainult" (feed OOS/churned, aga meil on oma ladu) → siis laoseis on KÕVA lagi
 * (tarnijalt ei saa juurde). Feed laos/tundmatu → fail-open (ei piira; HARD RULE #6).
 */
import { readFileSync } from "fs"
import { resolve } from "path"

interface FeedAvailItem {
  sku?: string
  availability?: string
  inventoryQuantity?: number
}

interface FeedAvailCache {
  bySku?: Record<string, FeedAvailItem>
}

let _cache: FeedAvailCache | null | undefined // undefined = pole proovitud, null = ei leidnud

/** Loeb feed-cache bySku map'i (availability + inventoryQuantity). Sama kandidaat-rada nagu feed-cost.ts. */
export function loadFeedBySku(): Record<string, FeedAvailItem> | null {
  if (_cache === undefined) {
    const candidates = [
      process.env.FEED_CACHE_PATH, // konteiner: /data/vevor-feed-cache.json
      resolve(process.cwd(), "data/feeds/vevor-feed-cache.json"),
      resolve(process.cwd(), "backend/data/feeds/vevor-feed-cache.json"),
      "/data/vevor-feed-cache.json",
    ].filter(Boolean) as string[]
    _cache = null
    for (const p of candidates) {
      try {
        const doc = JSON.parse(readFileSync(p, "utf8")) as FeedAvailCache
        if (doc && doc.bySku) {
          _cache = doc
          break
        }
      } catch {
        // proovi järgmist
      }
    }
  }
  return _cache ? _cache.bySku || null : null
}

/** Testide jaoks — unusta vahemälu. */
export function resetFeedAvailCache(): void {
  _cache = undefined
}

/** Turvapuhver env-ist (STOCK_SAFETY_BUFFER). Vigane/puuduv → 0 (tagasi-ühilduv). Port feed-stock.mjs. */
export function stockBuffer(): number {
  const n = Math.floor(Number(process.env.STOCK_SAFETY_BUFFER))
  return Number.isFinite(n) && n > 0 ? n : 0
}

/**
 * Kas toode on feedi järgi OTSAS (out of stock)? 1:1 port feed-stock.mjs#isOosFromFeed.
 * @param sku     variandi SKU
 * @param meta    product.metadata (vevor_sku churned-tuvastuseks)
 * @param bySku   feed-cache bySku map
 * @param buffer  turvapuhver (vaikimisi env STOCK_SAFETY_BUFFER)
 * @param ownQty  oma laoseis (Järk 2c) — >0 → EI ole kunagi otsas
 * @returns true = OOS
 */
export function isOosFromFeed(
  sku: string | null | undefined,
  meta: Record<string, unknown> | null | undefined,
  bySku: Record<string, FeedAvailItem> | null | undefined,
  buffer: number = stockBuffer(),
  ownQty = 0
): boolean {
  if (!sku) return false
  if (Number(ownQty) > 0) return false
  if (!bySku || Object.keys(bySku).length === 0) return false
  const entry = bySku[String(sku).trim()]
  if (entry) {
    if (entry.availability && entry.availability !== "in stock") return true
    if (Math.floor(entry.inventoryQuantity || 0) <= buffer) return true
    return false
  }
  const vevorSku = meta && meta.vevor_sku ? String(meta.vevor_sku).trim() : null
  return vevorSku && vevorSku === String(sku).trim() ? true : false
}
