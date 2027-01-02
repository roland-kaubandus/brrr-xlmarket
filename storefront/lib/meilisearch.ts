import { expandEstonianQuery } from "./morph-et"

const MEILI_HOST = process.env.MEILISEARCH_HOST || "http://127.0.0.1:7700"
const MEILI_KEY = process.env.MEILISEARCH_KEY || ""
const INDEX = "products"
const FETCH_TIMEOUT_MS = 8000

export interface MeiliTaxonomy {
  l1_slug?: string | null
  l2_slug?: string | null
  l3_slug?: string | null
  ancestors?: string[]
}

export type MeiliHit = {
  id: string
  title: string      // originaal EN (display fallback)
  title_en?: string   // otsinguindeks EN (toores)
  title_en_clean?: string   // EN-master: puhastatud display-title (eelistatud EN-locale'is)
  title_et?: string   // otsinguindeks ET
  handle: string      // BASE handle (muutumatu, vevor-english) — Medusa product.handle SSoT
  handle_et?: string  // lokaliseeritud alias (eestikeelne slug) — resolver OR-match
  handle_en?: string  // lokaliseeritud alias (puhas inglise slug)
  handle_ru?: string  // lokaliseeritud alias (RU translit ladina; olemas alles peale RU-launchi)
  description?: string
  description_en?: string
  description_en_clean?: string   // EN-master: puhastatud display-kirjeldus (eelistatud EN-locale'is)
  description_et?: string
  thumbnail?: string | null
  sku?: string
  price?: number
  // Optional because Meili may return document before full schema backfill,
  // or a newly-rotated admin key may reset index settings. Every consumer
  // MUST guard with `?? []` or optional chaining. See audit 2026-04-20 C5.
  categories?: string[] | null
  category_handles?: string[] | null
  spec_filters?: string[]
  filter_tokens?: string[]
  in_stock?: boolean
  // LÜNK 1b: archived=true → feed'ist lõplikult kadunud (≥90p) → "Väljamüüdud" silt. Eristub
  // in_stock=false ¬archived ("Ajutiselt otsas"). Optional — vana doc enne reindeksit ei sisalda.
  archived?: boolean
  translated?: boolean
  created_at?: number
  // Faas 5c — taxonomy v3 + ranking fields.
  // All optional because Meili may not yet expose them for every document
  // while the re-index backfill is in flight (spec §6.3 compat window).
  taxonomy?: MeiliTaxonomy
  vertical_slugs?: string[]
  brand?: string          // brändi-slug (filter/URL), deriveBrandSlug SSoT, indekseerija täidab
  brand_name?: string     // brändi kuvanimi (JSON-LD/PDP), indekseerija SSoT; tundmatu → "" (mitte VEVOR)
  discount_pct?: number
  popularity?: number
  _formatted?: {
    title?: string
    title_et?: string
    title_en?: string
    description?: string
    description_et?: string
    [key: string]: unknown
  }
}

/**
 * Locale-aware product title.
 * ET: prefer title_et, fall back to EN baseline if not yet translated.
 * EN / anything else: EN-master baseline — PUHASTATUD title_en_clean eelistatud (EN-master arhitektuur),
 *   fallback toorele (title/title_en), kui puhastust veel pole (backfill lennus).
 * The fallback chain is intentional — during rollout many products will have
 * no ET (ega puhastust) yet; showing raw EN is better than showing empty string.
 */
/** Title-väljade struktuurne alamhulk — nii MeiliHit kui denorm-line-item sobivad. */
export type LocalizableTitle = {
  title_et?: string | null
  title_en_clean?: string | null
  title?: string | null
  title_en?: string | null
}

export function getProductTitle(hit: LocalizableTitle, locale: string = 'en'): string {
  // HARD #14: võtme-põhine locale-valik. Iga mitte-EN locale loeb oma `title_<locale>`
  // välja (title_et, title_ru, …); uus keel = uus väli indeksis, 0 koodimuudatust.
  // EN = baseliin (puhastatud clean eelistatud) → ei loe `title_en` suffiksit üle.
  if (locale !== 'en') {
    const loc = (hit as Record<string, unknown>)[`title_${locale}`]
    if (typeof loc === 'string' && loc) return loc
  }
  return hit.title_en_clean || hit.title || hit.title_en || ''
}

/**
 * Locale-aware OUTGOING product handle (SSoT — mirror of getProductTitle).
 * Lokaliseeritud alias eelistatud (`handle_<locale>`); puudub → BASE `handle` (alati resolvib Medusa kaudu).
 * HARD #14: võtme-põhine → uus keel = uus `handle_<loc>` väli indeksis, 0 koodimuudatust.
 * EN = eelista puhast `handle_en`, fallback base. ET = `handle_et` fallback base.
 * Tagastab alati mittetühja (base on garanteeritud) — linkimis-sait ei saa kunagi tühja handle'it.
 */
export type LocalizableHandle = {
  handle: string
  handle_et?: string | null
  handle_en?: string | null
  handle_ru?: string | null
}

export function getProductHandle(hit: LocalizableHandle, locale: string = 'en'): string {
  const loc = (hit as Record<string, unknown>)[`handle_${locale}`]
  if (typeof loc === 'string' && loc) return loc
  return hit.handle
}

export function getProductDescription(hit: MeiliHit, locale: string = 'en'): string {
  if (locale !== 'en') {
    const loc = (hit as Record<string, unknown>)[`description_${locale}`]
    if (typeof loc === 'string' && loc) return loc
  }
  return hit.description_en_clean || hit.description || hit.description_en || ''
}

// escapeMeiliFilterValue + isSafeHandleToken = SSoT lib/filter-safe.ts-s (zero-dep, testitav).
// Re-eksport hoiab senised importijad (route'id, ai/tools, kategooria-leht) töös; import hoiab
// SELLE mooduli sisemise kasutuse (getMeiliProductByHandle) töös.
export { escapeMeiliFilterValue, isSafeHandleToken } from "./filter-safe"
import { escapeMeiliFilterValue, isSafeHandleToken } from "./filter-safe"

export type MeiliSearchResult = {
  hits: MeiliHit[]
  query: string
  processingTimeMs: number
  estimatedTotalHits?: number
  totalHits?: number
  facetDistribution?: Record<string, Record<string, number>>
  facetStats?: Record<string, { min: number; max: number }>
}

export type SearchOptions = {
  q: string
  limit?: number
  offset?: number
  sort?: string[]
  filter?: string | string[]
  facets?: string[]
  attributesToHighlight?: string[]
  highlightPreTag?: string
  highlightPostTag?: string
}

// Split compound words that users commonly type without spaces
function expandCompoundWords(q: string): string {
  // Match camelCase or long lowercase words that look like compounds
  const compounds: Record<string, string> = {
    powertools: "power tools", powertool: "power tool",
    drillpress: "drill press", heatgun: "heat gun",
    aircompressor: "air compressor", pressurewasher: "pressure washer",
    meatgrinder: "meat grinder", tablesaw: "table saw",
    bandsaw: "band saw", poolpump: "pool pump",
    waterpump: "water pump", gardenhose: "garden hose",
    solarpanel: "solar panel", lawnmower: "lawn mower",
    icemaker: "ice maker", boatcover: "boat cover",
    workbench: "work bench", snowblower: "snow blower",
    chestfreezer: "chest freezer", woodlathe: "wood lathe",
    metallathe: "metal lathe", weldinghelmets: "welding helmets",
    weldinghelmet: "welding helmet", anglegrinder: "angle grinder",
    chainsaws: "chain saws", chainsaw: "chain saw",
    floorjack: "floor jack", carjack: "car jack",
  }
  return q.split(/\s+/).map(w => compounds[w.toLowerCase()] || w).join(" ")
}

/** Look up a single product by handle to get localized title/description */
export async function getMeiliProductByHandle(handle: string): Promise<MeiliHit | null> {
  if (!isSafeHandleToken(handle)) return null
  try {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    const res = await fetch(`${MEILI_HOST}/indexes/${INDEX}/search`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Authorization": `Bearer ${MEILI_KEY}`,
        "Content-Type": "application/json",
      },
      // OR-match: sissetulev URL võib olla BASE handle VÕI lokaliseeritud alias (handle_et/en/ru).
      // Meili tagastab toote, mille mis tahes handle-väli kattub → kutsuja kasutab base `hit.handle`.
      body: JSON.stringify({
        q: "",
        limit: 1,
        filter: [
          `handle = "${escapeMeiliFilterValue(handle)}" OR handle_et = "${escapeMeiliFilterValue(handle)}" OR handle_en = "${escapeMeiliFilterValue(handle)}" OR handle_ru = "${escapeMeiliFilterValue(handle)}"`,
        ],
      }),
      next: { revalidate: 300 },
    }).finally(() => clearTimeout(timeout))
    if (!res.ok) {
      console.error(`[getMeiliProductByHandle] Meili ${res.status} for handle="${handle}"`)
      return null
    }
    const data = await res.json()
    return data.hits?.[0] || null
  } catch (err) {
    console.error(`[getMeiliProductByHandle] fetch failed for handle="${handle}":`, err instanceof Error ? err.message : err)
    return null
  }
}

/**
 * Batch-lookup lokaliseeritud title-väljad mitme handle kohta ÜHE Meili-päringuga
 * (`handle IN [...]`). Kasutab cart/checkout item-rikastus (title_et EN asemel).
 * Best-effort: Meili maas / vigane → tühi Map (kutsuja fallback'ib EN denormi peale).
 * Tagastab Map<handle, {title_et, title_en_clean, title, title_en}>.
 */
export async function getMeiliTitlesByHandles(
  handles: string[]
): Promise<Map<string, Pick<MeiliHit, "title_et" | "title_en_clean" | "title" | "title_en">>> {
  const out = new Map<string, Pick<MeiliHit, "title_et" | "title_en_clean" | "title" | "title_en">>()
  const safe = Array.from(new Set(handles.filter((h) => isSafeHandleToken(h))))
  if (safe.length === 0) return out
  try {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    const inList = safe.map((h) => `"${escapeMeiliFilterValue(h)}"`).join(", ")
    const res = await fetch(`${MEILI_HOST}/indexes/${INDEX}/search`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Authorization": `Bearer ${MEILI_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        q: "",
        limit: safe.length,
        filter: [`handle IN [${inList}]`],
        attributesToRetrieve: ["handle", "title_et", "title_en_clean", "title", "title_en"],
      }),
      next: { revalidate: 300 },
    }).finally(() => clearTimeout(timeout))
    if (!res.ok) {
      console.error(`[getMeiliTitlesByHandles] Meili ${res.status} for ${safe.length} handles`)
      return out
    }
    const data = await res.json()
    for (const hit of data.hits || []) {
      if (hit?.handle) {
        out.set(hit.handle, {
          title_et: hit.title_et,
          title_en_clean: hit.title_en_clean,
          title: hit.title,
          title_en: hit.title_en,
        })
      }
    }
    return out
  } catch (err) {
    console.error(`[getMeiliTitlesByHandles] fetch failed:`, err instanceof Error ? err.message : err)
    return out
  }
}

async function meiliSearchRaw(q: string, options: SearchOptions): Promise<MeiliSearchResult> {
  const body: Record<string, unknown> = {
    q,
    limit: options.limit ?? 24,
    offset: options.offset || 0,
    attributesToHighlight: options.attributesToHighlight || ["title"],
    highlightPreTag: options.highlightPreTag || "<mark>",
    highlightPostTag: options.highlightPostTag || "</mark>",
  }

  if (options.sort?.length) body.sort = options.sort
  if (options.filter) body.filter = options.filter
  if (options.facets?.length) body.facets = options.facets

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  const res = await fetch(`${MEILI_HOST}/indexes/${INDEX}/search`, {
    method: "POST",
    signal: controller.signal,
    headers: {
      "Authorization": `Bearer ${MEILI_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    next: { revalidate: 60 }, // cache 1 min — MeiliSearch results don't change per-second
  }).finally(() => clearTimeout(timeout))

  if (!res.ok) {
    throw new Error(`MeiliSearch error: ${res.status}`)
  }

  return res.json()
}

export async function searchProducts(options: SearchOptions): Promise<MeiliSearchResult> {
  // KIHT 1 Eesti liitsõna-otsing: inglise liitsõna-expand → Eesti käände-normaliseerimine (lemma).
  const englishExpanded = expandCompoundWords(options.q)
  const { primary, heads } = expandEstonianQuery(englishExpanded)

  const result = await meiliSearchRaw(primary, options)

  // NULL-TULEMUSE VARUVARIANT (deterministlik, Tarmo): primaarne (lemma) andis alla läve →
  // proovi liitsõna VIIMAST komponenti (praeahi→ahi, aurupesur→pesur). Lävi = SUHTELINE (päringu
  // limit, 1 leht), MITTE fikseeritud arv. Kasuta fallbacki AINULT kui see annab rohkem tabamusi.
  const limit = options.limit ?? 24
  if (heads && heads !== primary && (result.estimatedTotalHits ?? 0) < limit) {
    try {
      const fallback = await meiliSearchRaw(heads, options)
      if ((fallback.estimatedTotalHits ?? 0) > (result.estimatedTotalHits ?? 0)) {
        return fallback
      }
    } catch {
      // fallback-viga ei tohi primaar-tulemust katki teha
    }
  }

  return result
}
