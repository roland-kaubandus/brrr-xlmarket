/**
 * backend/src/lib/feed-cost.ts — Tellimuse-hetke PÄRIS ostuhind tarnija feed'ist (Tarmo 2026-12-24).
 *
 * MIKS: cost_net tagasiarvutus (pricing-invert) on HINNANG (≈) — ei tea tegelikku ostuhinda, kui
 * salvestatud marginaal puudub. Feed-cache sisaldab VEVOR feed'i PÄRIS MAP-hinda (priceEur) → sellest
 * saab cost_net FORWARD arvutada (⤓ feed-hind), mitte tagasi. See on tõene ostu-poolne hind.
 *
 * HARD RULE #5: ÜKS transform (computeFeedCost), kaks kutsujat — (a) order.placed hook (uus tellimus,
 * delta → ⤓ feed-hind) ja (b) backfill-runner (vanad tellimused EI saa feed-hinda tellimuse hetkest
 * → kasutavad tagasiarvutust ≈, feedLookup=false). Fail-soft: cache puudu / SKU puudu → null (üks
 * rida jääb hinnanguks, EI peata snapshot'i).
 *
 * Valem (sama SSoT nagu cost-engine.mjs, forward-suund):
 *   cost_net = priceEur ÷ (1 + source_vat_rate) × (1 − discount_value)
 * source_vat_rate + discount_value tulevad getSupplierPricing-ist (suppliers.generated.yaml).
 */
import { readFileSync } from "fs"
import { resolve } from "path"
import { getSupplierPricing } from "./supplier-info.js"

interface FeedItem {
  sku?: string
  upc?: string
  priceEur?: number
}

interface FeedCache {
  bySku?: Record<string, FeedItem>
  byUpc?: Record<string, FeedItem>
}

let _cache: FeedCache | null | undefined // undefined = pole proovitud, null = ei leidnud

function loadFeedCache(): FeedCache | null {
  if (_cache !== undefined) return _cache
  const candidates = [
    process.env.FEED_CACHE_PATH, // konteiner: /data/vevor-feed-cache.json
    resolve(process.cwd(), "data/feeds/vevor-feed-cache.json"),
    resolve(process.cwd(), "backend/data/feeds/vevor-feed-cache.json"),
    "/data/vevor-feed-cache.json",
  ].filter(Boolean) as string[]
  for (const p of candidates) {
    try {
      const doc = JSON.parse(readFileSync(p, "utf8")) as FeedCache
      if (doc && (doc.bySku || doc.byUpc)) {
        _cache = doc
        return _cache
      }
    } catch {
      // proovi järgmist
    }
  }
  _cache = null
  return _cache
}

/** Testide / pikkade protsesside jaoks — unusta vahemälu (nt uus feed-import). */
export function resetFeedCostCache(): void {
  _cache = undefined
}

export interface FeedCost {
  feed_price_eur_cents: number // tarnija feed MAP (toores ostu-pool, ⤓ tõend)
  feed_cost_net_cents: number // cost_net feed-hinnast (allahindlus + source-KM maha)
}

/**
 * Feed'ist PÄRIS cost_net. Tundmatu SKU/UPC või puuduv cache/tarnija → null (fail-soft, 1 rida ≈).
 * @param sku variandi SKU (= tarnija SKU), nt metadata.vevor_sku
 * @param upc tarnija UPC (varu-võti, kui SKU ei matchi)
 * @param supplierSlug tarnija slug (getSupplierPricing jaoks)
 */
export function computeFeedCost(
  sku: string | null | undefined,
  upc: string | null | undefined,
  supplierSlug: string | null | undefined
): FeedCost | null {
  const cache = loadFeedCache()
  if (!cache) return null
  const skuKey = String(sku || "").trim()
  const upcKey = String(upc || "").trim()
  const item = (skuKey && cache.bySku?.[skuKey]) || (upcKey && cache.byUpc?.[upcKey]) || null
  if (!item || typeof item.priceEur !== "number" || !(item.priceEur > 0)) return null
  const pricing = getSupplierPricing(supplierSlug)
  if (!pricing) return null
  const costNet = (item.priceEur / (1 + pricing.source_vat_rate)) * (1 - pricing.discount_value)
  if (!(costNet > 0)) return null
  return {
    feed_price_eur_cents: Math.round(item.priceEur * 100),
    feed_cost_net_cents: Math.round(costNet * 100),
  }
}
