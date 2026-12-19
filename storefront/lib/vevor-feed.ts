import { readFile } from "node:fs/promises"
import path from "path"

export type VevorFeedEntry = {
  sku: string
  upc?: string | null
  title: string
  descriptionHtml?: string | null
  descriptionText?: string | null
  richDescriptionHtml?: string | null
  descriptionAd?: string | null
  link?: string | null
  country?: string | null
  condition?: string | null
  priceEur?: number | null
  availability?: string | null
  inventoryQuantity?: number | null
  weightKg?: number | null
  shippingWeightKg?: number | null
  image?: string | null
  originalImages?: string[]
  galleryImages?: string[]
  mainOriginalImage?: string | null
  brand?: string | null
  productType?: string | null
  sellingPoints?: string[]
  dimensions?: { high: number | null; wide: number | null; long: number | null; unit: string } | null
  attributes?: Array<{ name: string; value: string | null }> | null
  spu?: string | null
}

type FeedCache = {
  generatedAt: string
  count: number
  bySku: Record<string, VevorFeedEntry>
  byUpc: Record<string, VevorFeedEntry>
}

let cachedFeed: FeedCache | null | undefined
let feedLoadInflight: Promise<FeedCache | null> | null = null

const FEED_CACHE_TTL_MS = 10 * 60 * 1000 // 10 min
let feedCachedAt = 0

async function loadFeedCache(): Promise<FeedCache | null> {
  const candidates = [
    path.resolve(/* turbopackIgnore: true */ process.cwd(), "../backend/data/feeds/vevor-feed-cache.json"),
    path.resolve(/* turbopackIgnore: true */ process.cwd(), "../data/feeds/vevor-feed-cache.json"),
  ]

  for (const candidate of candidates) {
    try {
      const raw = await readFile(candidate, "utf-8")
      return JSON.parse(raw) as FeedCache
    } catch {
      continue
    }
  }

  return null
}

async function readFeedCacheAsync(): Promise<FeedCache | null> {
  const now = Date.now()
  if (cachedFeed !== undefined && cachedFeed !== null && now - feedCachedAt < FEED_CACHE_TTL_MS) {
    return cachedFeed
  }

  if (feedLoadInflight) return feedLoadInflight

  feedLoadInflight = Promise.race([
    loadFeedCache(),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 1000)),
  ])
    .then((result) => {
      cachedFeed = result
      feedCachedAt = Date.now()
      feedLoadInflight = null
      return result
    })
    .catch(() => {
      feedLoadInflight = null
      return cachedFeed ?? null
    })

  return feedLoadInflight
}

// Sync wrapper kept for backward compat — returns cached data only, never blocks
function readFeedCache(): FeedCache | null {
  if (cachedFeed !== undefined) return cachedFeed
  // Trigger async load for next call
  readFeedCacheAsync()
  return null
}

function normalizeLookup(value?: string | null) {
  return String(value || "").trim()
}

export async function getVevorFeedEntryAsync(params: { vevorSku?: string | null; vevorUpc?: string | null }): Promise<VevorFeedEntry | null> {
  const feed = await readFeedCacheAsync()
  if (!feed) return null

  const sku = normalizeLookup(params.vevorSku)
  if (sku && feed.bySku[sku]) return feed.bySku[sku]

  const upc = normalizeLookup(params.vevorUpc)
  if (upc && feed.byUpc[upc]) return feed.byUpc[upc]

  return null
}

/**
 * Feed-cache OOS-predikaat — SAMA loogika, mille põhjal feed-sync.sh Meili `in_stock`'i seab
 * (feed-sync.sh:179: `availability!=='in stock' || inventoryQuantity===0` → OOS). ÜKS tõde.
 */
export function feedEntryInStock(entry: VevorFeedEntry): boolean {
  return entry.availability === "in stock" && (entry.inventoryQuantity || 0) > 0
}

/**
 * "Viimased tükid" lävi — SSoT (üks koht, kus madal-laos defineeritud).
 *
 * Tarmo 2026-12-19: lao-puhver N=0 (müü KÕIK, mida feed näitab — paljudel kalleil
 * VEVOR-toodetel ainult 1 tk, puhver peidaks need). AGA kui feed-kogus on 1–2, kuva
 * tootelehel "Viimased tükid" / "Last items", et klient teaks piiratud saadavusest.
 *
 * Tagastab feed-koguse (1..max) kui madal-laos + in-stock, muidu null.
 * NB: kutsuja peab lisaks kontrollima feedInStock (Meili SSoT) — badge kuvatakse AINULT
 * kui ostunupp on aktiivne (väldib "Viimased tükid" + "Otsas" vastuolu). Vt route.ts.
 */
export const LOW_STOCK_BADGE_MAX = 2
export function feedEntryLowStockQty(entry: VevorFeedEntry | null, max = LOW_STOCK_BADGE_MAX): number | null {
  if (!entry || !feedEntryInStock(entry)) return null
  const q = Math.floor(Number(entry.inventoryQuantity))
  return Number.isFinite(q) && q >= 1 && q <= max ? q : null
}

/**
 * SSoT laoseisu-derivatsioon — ÜKS tõde nii toote-detaili OOS-fallback'ile (route.ts) kui
 * schema.org JsonLd `availability`'le (SEO / Google Shopping). Väldib teist hardcode'i.
 *
 * Prioriteet:
 *   1. Meili `in_stock` (feed-juhitud, autoritatiivne) — kui meiliHit olemas.
 *   2. MEILI-MAAS → feed-cache predikaat (feedEntryInStock) — Meili-sõltumatu, sama feed-tõde.
 *   3. Muidu (Meili maas + feed-cache puudub) → false (KONSERVATIIVNE: laoseis teadmata → OOS,
 *      MITTE eelda "laos"; väldib tarnimatu toote müüki + Google-karistust vale "InStock" eest).
 *
 * Tagastab: true=laos · false=OOS · undefined=Meili annab in_stock-välja ilma väärtuseta
 * (harv; JsonLd + ostuvärav kohtlevad !==true konservatiivselt OOS-ina).
 */
export function deriveInStock(args: {
  meiliHit: { in_stock?: boolean } | null
  feedEntry: VevorFeedEntry | null
}): boolean | undefined {
  const { meiliHit, feedEntry } = args
  if (meiliHit) return meiliHit.in_stock
  if (feedEntry) return feedEntryInStock(feedEntry)
  return false
}

export function getVevorFeedEntry(params: { vevorSku?: string | null; vevorUpc?: string | null }): VevorFeedEntry | null {
  const feed = readFeedCache()
  if (!feed) return null

  const sku = normalizeLookup(params.vevorSku)
  if (sku && feed.bySku[sku]) return feed.bySku[sku]

  const upc = normalizeLookup(params.vevorUpc)
  if (upc && feed.byUpc[upc]) return feed.byUpc[upc]

  return null
}
