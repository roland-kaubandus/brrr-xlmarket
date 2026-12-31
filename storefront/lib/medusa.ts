import { cache } from "react"
import { intlLocaleOf } from "@/lib/locale-profile"
import { activeRegionId } from "@/lib/site-profile"

const MEDUSA_URL = process.env.NEXT_PUBLIC_MEDUSA_URL!
const API_KEY = process.env.NEXT_PUBLIC_MEDUSA_KEY!
const REGION_ID = activeRegionId() // SITE-profiilist (HARD RULE #14), env NEXT_PUBLIC_REGION_ID fallback
const FETCH_TIMEOUT_MS = 10000
const MAX_CONCURRENT_FETCHES = 3

// Semaphore to limit concurrent Medusa API calls
let activeFetches = 0
const waitQueue: Array<() => void> = []

const SEMAPHORE_TIMEOUT_MS = 5000

function acquireSlot(): Promise<void> {
  if (activeFetches < MAX_CONCURRENT_FETCHES) {
    activeFetches++
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const idx = waitQueue.indexOf(entry)
      if (idx >= 0) waitQueue.splice(idx, 1)
      reject(new Error("Medusa semaphore timeout"))
    }, SEMAPHORE_TIMEOUT_MS)
    // NB: EI tee activeFetches++ siin — handoff'il läheb vabastava fetch'i slot
    // otse sellele ootajale (releaseSlot ei dekrementi handoff-harus). Varem oli
    // siin ++, mis topelt-loendas (leke +1 iga kontenditud handoff'il → activeFetches
    // ratchet üles → püsivalt ≥MAX → kõik acquireSlot 5s timeout → getProduct hang).
    const entry = () => { clearTimeout(timer); resolve() }
    waitQueue.push(entry)
  })
}

function releaseSlot() {
  const next = waitQueue.shift()
  if (next) {
    next() // hand slot to next waiter
  } else {
    activeFetches--
  }
}

async function medusaFetch<T>(path: string, options?: RequestInit & { revalidate?: number }): Promise<T> {
  await acquireSlot()
  const { revalidate, ...fetchOptions } = options || {}
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(`${MEDUSA_URL}${path}`, {
      ...fetchOptions,
      signal: fetchOptions.signal ?? controller.signal,
      headers: {
        "x-publishable-api-key": API_KEY,
        "Content-Type": "application/json",
        ...fetchOptions?.headers,
      },
      next: revalidate !== undefined ? { revalidate } : undefined,
    })
    clearTimeout(timeout)
    if (!res.ok) {
      throw new Error(`Medusa API error: ${res.status} ${res.statusText}`)
    }
    return res.json()
  } finally {
    clearTimeout(timeout)
    releaseSlot()
  }
}

// --- Types ---

export type MedusaPrice = {
  calculated_amount: number
  original_amount: number
  currency_code: string
}

export type ProductOptionValue = {
  id?: string
  value: string
}

export type ProductOption = {
  id: string
  title: string
  values: Array<ProductOptionValue | string>
}

export type ProductVariantOption = {
  id?: string
  value?: string
  option_id?: string
  option?: {
    id?: string
    title?: string
  } | null
  option_value?: {
    value?: string
  } | null
}

export type ProductVariant = {
  id: string
  title: string
  calculated_price: MedusaPrice
  sku?: string | null
  manage_inventory?: boolean
  allow_backorder?: boolean
  inventory_quantity?: number | null
  options?: ProductVariantOption[]
}

export type ProductImage = {
  id: string
  url: string
}

export type ProductCategory = {
  id: string
  name: string
  handle: string
  parent_category_id: string | null
  parent_category?: ProductCategory | null
  category_children?: ProductCategory[]
}

export type Product = {
  id: string
  title: string
  handle: string
  description: string | null
  thumbnail: string | null
  images: ProductImage[]
  options?: ProductOption[]
  variants: ProductVariant[]
  categories: ProductCategory[]
  created_at: string
  metadata?: Record<string, unknown>
  in_stock?: boolean
  // LÜNK 1b: archived=true → feed'ist lõplikult kadunud → "Väljamüüdud" (vs in_stock=false ¬archived
  // = "Ajutiselt otsas"). Meili `archived` väljast (map-meili-hit.ts).
  archived?: boolean
}

// --- Products ---

type ProductsResponse = {
  products: Product[]
  count: number
  offset: number
  limit: number
}

export async function getProducts(params: {
  limit?: number
  offset?: number
  category_id?: string[]
  q?: string
  order?: string
} = {}): Promise<ProductsResponse> {
  const search = new URLSearchParams()
  search.set("region_id", REGION_ID)
  search.set("fields", "*variants,*variants.calculated_price,+metadata")
  search.set("limit", String(params.limit || 20))
  search.set("offset", String(params.offset || 0))
  if (params.q) search.set("q", params.q)
  if (params.order) search.set("order", params.order)
  if (params.category_id) {
    params.category_id.forEach(id => search.append("category_id[]", id))
  }
  return medusaFetch<ProductsResponse>(`/store/products?${search}`, { revalidate: 3600 }) // cache 2 min
}

export async function getProductsByHandles(handles: string[]): Promise<Product[]> {
  const uniqueHandles = [...new Set(handles.filter(Boolean))].slice(0, 100)
  if (uniqueHandles.length === 0) return []

  const search = new URLSearchParams()
  search.set("region_id", REGION_ID)
  search.set("fields", "*variants,*variants.calculated_price,+metadata,+images,+categories")
  search.set("limit", String(uniqueHandles.length))
  for (const handle of uniqueHandles) {
    search.append("handle[]", handle)
  }

  const res = await medusaFetch<ProductsResponse>(`/store/products?${search}`, { revalidate: 300 })
  return res.products || []
}

export const getProduct = cache(async function getProduct(handle: string): Promise<Product | null> {
  try {
    const res = await medusaFetch<ProductsResponse>(
      // Cart-stall juur (2026-06-07): query.graph SÜGAV relatsiooni-laiendus
      // (`*categories` parent-ahel 15.8s + `calculated_price` pricing-moodul 9.9s
      // 8-paralleelselt) ujutab event-loop'i → freeze. KÕIK 17105 toodet on
      // 1-variant + Meili price === Medusa calc_price → hind/stock tuleb Meili'st
      // (route). Medusa'st AINULT: metadata (JSONB column, odav — _et+rich desc),
      // images (odav 0.12s — galerii), categories MINIMAALSED scalar-fieldid (EI
      // wildcard → väldib parent-ahelat), variant.id (add-to-cart jaoks).
      // EI: calculated_price, inventory_quantity, options, *variants/*categories.
      `/store/products?handle=${handle}&region_id=${REGION_ID}&fields=title,handle,thumbnail,+metadata,images.id,images.url,categories.id,categories.name,categories.handle,variants.id,variants.title,variants.sku`,
      { revalidate: 3600 } // cache 5 min
    )
    return res.products[0] || null
  } catch (err) {
    console.error(`[getProduct] fetch failed for handle="${handle}":`, err instanceof Error ? err.message : err)
    return null
  }
})

// OUTLET oma-lao laoseis (Tarmo 2026-12-30, bug 2). Outlet-toode = OMA ladu, 1 unikaalne ühik →
// laoseis tuleb Medusa HALLATAVAST inventuurist (manage_inventory=true, reaalne level loodud create-
// routes), MITTE feed-loogikast (deriveInStock → false kuni Meili indekseerib → "Ajutiselt otsas" bug).
// Müüdud → inventory_quantity=0 → "Müüdud". Dummy-100 hoiatus (getProduct kommentaar) kehtib AINULT
// feed-toodetele (hallatud inventuur puudub); Outlet-tootel on reaalne level → usaldusväärne.
// EI cache'i (laoseis peab olema värske). Viga/puudu → null → kutsuja vaikimisi saadaval (müügi-409 kaitseb).
export async function getOutletStock(handle: string): Promise<{ available: boolean } | null> {
  try {
    const res = await medusaFetch<ProductsResponse>(
      `/store/products?handle=${encodeURIComponent(handle)}&fields=variants.id,variants.manage_inventory,variants.allow_backorder,variants.inventory_quantity`,
      { revalidate: 0 }
    )
    const v = res.products?.[0]?.variants?.[0]
    if (!v) return null
    if (v.allow_backorder) return { available: true }
    if (v.manage_inventory === false) return { available: true }
    if (typeof v.inventory_quantity === "number") return { available: v.inventory_quantity > 0 }
    return { available: true }
  } catch (err) {
    console.error(`[getOutletStock] fetch failed for handle="${handle}":`, err instanceof Error ? err.message : err)
    return null
  }
}

// OMA-LAO ELUS KOGUS (Järk 2, Tarmo 2026-12-31). Feed-toode, millel on OMA laoseisu
// (xl_stock_cost qty_on_hand>0), müüakse laost: tootelehel "Meie laost" + lühem tarneaeg (a),
// jääb müügis ka feed-churnil (e), korvi-värav blokeerib oversell'i (c). SSoT = backend
// /store/xl-own-stock (ownStockBySku). EI cache'i (laoseis peab olema värske, nagu getOutletStock).
// Bränd-/tarnija-agnostiline. Viga/puudu → {} (ohutu vaikimisi: käitub nagu dropship, feed-tõde).
export async function getOwnStock(skus: string[]): Promise<Record<string, number>> {
  const clean = Array.from(new Set((skus || []).map((s) => (s || "").trim()).filter(Boolean)))
  if (clean.length === 0) return {}
  try {
    const res = await medusaFetch<{ stock?: Record<string, number> }>(
      `/store/xl-own-stock?skus=${encodeURIComponent(clean.join(","))}`,
      { revalidate: 0 }
    )
    return res.stock && typeof res.stock === "object" ? res.stock : {}
  } catch (err) {
    console.error(`[getOwnStock] fetch failed:`, err instanceof Error ? err.message : err)
    return {}
  }
}

// --- Categories ---

type CategoriesResponse = {
  product_categories: ProductCategory[]
  count: number
}

const CATEGORY_PAGE_SIZE = 500

function buildCategoryQuery(offset: number) {
  return `/store/product-categories?limit=${CATEGORY_PAGE_SIZE}&offset=${offset}&fields=id,name,handle,parent_category_id`
}

export async function getCategories(): Promise<ProductCategory[]> {
  const all: ProductCategory[] = []
  let offset = 0
  let total = Number.POSITIVE_INFINITY
  const deadline = Date.now() + 10000

  while (offset < total) {
    if (Date.now() > deadline) break
    const res = await medusaFetch<CategoriesResponse>(buildCategoryQuery(offset), { revalidate: 3600 })
    const page = res.product_categories || []
    all.push(...page)
    total = res.count ?? all.length
    if (page.length === 0 || page.length < CATEGORY_PAGE_SIZE) break
    offset += page.length
  }

  return all
}

export const getCategoryByHandle = cache(async (handle: string): Promise<ProductCategory | null> => {
  const res = await medusaFetch<CategoriesResponse>(
    `/store/product-categories?handle=${handle}&include_ancestors_tree=true`
  )
  return res.product_categories[0] || null
})

// --- Cart ---

type CartResponse = {
  cart: any
}

export async function createCart(): Promise<any> {
  return medusaFetch<CartResponse>("/store/carts", {
    method: "POST",
    body: JSON.stringify({ region_id: REGION_ID }),
  })
}

export async function getCart(cartId: string): Promise<any> {
  return medusaFetch<CartResponse>(`/store/carts/${cartId}`)
}

export async function addToCart(cartId: string, variantId: string, quantity: number): Promise<any> {
  return medusaFetch<CartResponse>(`/store/carts/${cartId}/line-items`, {
    method: "POST",
    body: JSON.stringify({ variant_id: variantId, quantity }),
  })
}

// --- CMS ---

export type CmsContent = {
  hero: {
    title: string
    subtitle: string
    buttonText: string
    buttonLink: string
    visible: boolean
  }
  announcement: {
    text: string
    link: string
    visible: boolean
  }
  banners: Array<{
    id: string
    title: string
    subtitle: string
    buttonText: string
    buttonLink: string
    bgColor: string
    textColor: string
    visible: boolean
    position: string
  }>
  campaigns: Array<{
    id: string
    title: string
    description: string
    link: string
    visible: boolean
  }>
}

export async function getCmsContent(): Promise<CmsContent> {
  try {
    const res = await medusaFetch<{ content: CmsContent }>("/store/cms")
    return res.content
  } catch {
    return {
      hero: { title: "Not your ordinary online store!", subtitle: "Thousands of special products at great prices.", buttonText: "Browse Products", buttonLink: "/kategooriad", visible: true },
      announcement: { text: "", link: "", visible: false },
      banners: [],
      campaigns: [],
    }
  }
}

// --- Helpers ---

/**
 * BCP-47 number-format tag — SSoT locale-profiilist (config/locales/<locale>.json).
 * ET → "et-EE" ("1 403,44 €"), EN / määramata → "en-IE" ("€1,403.44").
 * Delegeerib `intlLocaleOf`-ile (HARD RULE #14 §1): uus keel = uus profiil-fail, 0 koodi.
 * Vaikimisi (ilma argumendita) → "en" profiil (en-IE) → senised kutsujad ei muutu.
 */
export function intlLocale(locale?: string): string {
  // Käitumis-säiliv: ilma locale'ita → "en" profiil (en-IE), nagu vana ternaar.
  // (defaultLocale on 'et', AGA hinna-helperi ajalooline vaikeväärtus = EN-vorming.)
  return intlLocaleOf(locale || "en")
}

export function formatPrice(amount: number, currency = "EUR", locale?: string): string {
  return new Intl.NumberFormat(intlLocale(locale), {
    style: "currency",
    currency,
    // "always": eesti CLDR kasutab minimumGroupingDigits=2 → 4-kohaline täisosa (1403)
    // jääks tühikuta ("1403,44 €"). "always" sunnib tuhandelise eraldaja ka siis →
    // "1 403,44 €" (Tarmo nõue). EN-IE grupeerib niikuinii 1000+, seega muutumatu.
    useGrouping: "always",
  }).format(amount / 100)
}

export { REGION_ID }
