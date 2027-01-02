import type { MetadataRoute } from "next"
import { allVerticalSlugs } from "@/lib/verticals"
import { searchProducts } from "@/lib/meilisearch"
import { activeRegionId } from "@/lib/site-profile"
import { locales } from "@/lib/locales"

// DÜNAAMILINE / RUNTIME (Tarmo 2026-10-13): sitemap genereeritakse päringu-ajal medusa pealt,
// MITTE build-ajal. JUURPÕHJUS: `force-static` prerenderdas build-ajal, kus medusa polnud
// kättesaadav → ainult ~30 staatilist URL-i (0 toodet/kategooriat). `force-dynamic` EI prerenderda
// build-ajal → ükski tühi versioon ei teki; runtime'is käib medusa (18968 toodet + 1688 kat) ja
// sitemap täitub täielikult. Crawler'id küsivad sitemap'i harva → per-päring arvutus on OK.
// Deploy-värav (coolify-deploy.sh) fail-loud'ib Telegrami, kui sitemap jääb ootamatult väikeseks.
export const dynamic = "force-dynamic"

const BASE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://xlmarket.ee"
const MEDUSA_URL = process.env.NEXT_PUBLIC_MEDUSA_URL!
const API_KEY = process.env.NEXT_PUBLIC_MEDUSA_KEY!
const REGION_ID = activeRegionId() // SITE-profiilist (HARD RULE #14), env NEXT_PUBLIC_REGION_ID fallback

async function medusaFetch<T>(path: string): Promise<T> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 3000)
  try {
    const res = await fetch(`${MEDUSA_URL}${path}`, {
      headers: { "x-publishable-api-key": API_KEY },
      signal: controller.signal,
    })
    if (!res.ok) throw new Error(`Medusa ${res.status}`)
    return res.json()
  } finally {
    clearTimeout(timeout)
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const LOCALES = locales // SSoT (HARD #14) — uus keel lisandub automaatselt
  const STATIC_PAGES = [
    { path: "", changeFrequency: "daily" as const, priority: 1.0 },
    { path: "/kategooriad", changeFrequency: "daily" as const, priority: 0.8 },
    { path: "/alustajale", changeFrequency: "weekly" as const, priority: 0.8 },
    { path: "/arikliendile", changeFrequency: "weekly" as const, priority: 0.7 },
    { path: "/meist", changeFrequency: "monthly" as const, priority: 0.3 },
    { path: "/kontakt", changeFrequency: "monthly" as const, priority: 0.3 },
    { path: "/tarne", changeFrequency: "monthly" as const, priority: 0.3 },
    { path: "/tagastamine", changeFrequency: "monthly" as const, priority: 0.3 },
    { path: "/tingimused", changeFrequency: "monthly" as const, priority: 0.3 },
    { path: "/privaatsus", changeFrequency: "monthly" as const, priority: 0.3 },
    { path: "/kupsised", changeFrequency: "monthly" as const, priority: 0.3 },
  ]

  const entries: MetadataRoute.Sitemap = []
  for (const locale of LOCALES) {
    for (const page of STATIC_PAGES) {
      entries.push({
        url: `${BASE_URL}/${locale}${page.path}`,
        lastModified: page.path === "" ? new Date() : undefined,
        changeFrequency: page.changeFrequency,
        priority: page.priority,
      })
    }
    // Verticals (Faas 4): /alustajale/{slug}
    for (const v of allVerticalSlugs()) {
      entries.push({
        url: `${BASE_URL}/${locale}/${v.mode}/${v.slug}`,
        changeFrequency: "weekly",
        priority: 0.8,
      })
    }
  }

  // 60s: ~40 toote-päringut (18968/500) + kategooriad, iga 3s timeout'iga. 15s kärpis sitemap'i.
  const deadline = Date.now() + 60_000

  // REEGEL B (Tarmo 2026-12-16, DÜNAAMILINE — mitte käsitsi loend): count=0 L3 jäetakse sitemap'ist VÄLJA.
  // Allikas = Meili `taxonomy.ancestors` facet (SAMA SSoT kui nav/MegaMenu `getChildrenWithProductCounts`
  // + kategooria-lehe noindex-värav) → handle, millel ≥1 toode alampuus. Toode tagasi kategooriasse →
  // facet-count>0 → kategooria ilmub automaatselt tagasi (ükski käsitsi loend ei aegu).
  // FAIL-OPEN: kui Meili-facet ebaõnnestub (down/timeout) → ÄRA filtreeri (kaasa KÕIK) — transientne
  // Meili-katkestus EI tohi sitemap'i tühjendada (deploy-värav fail-loud'ib väikese sitemap'i niikuinii).
  // CAP-DETEKTOR (2026-12-17): Meili facet-jaotus tagastab MAX maxValuesPerFacet väärtust
  // (SSoT index-meilisearch.mjs = 5000). Kui jaotus jõuab täpselt cap-ini → TRUNKEERITUD
  // (alfabeetiline lõige) → me EI tea, millised handle'd välja jäid → fail-open (kaasa KÕIK).
  // Ilma selleta jättis cap=500 ~1471 mitte-tühja kategooriat (v4-kodu…v4-tööriistad) sitemap'ist
  // vaikselt välja. Kataloogi kasvades (>5000) peatab sama vaikse SEO-regressiooni.
  const FACET_CAP = 5000
  let nonEmptyHandles: Set<string> | null = null
  try {
    const facetRes = await searchProducts({ q: "", limit: 0, offset: 0, facets: ["taxonomy.ancestors"] })
    const fd = facetRes.facetDistribution?.["taxonomy.ancestors"] || {}
    const keys = Object.keys(fd)
    if (keys.length >= FACET_CAP) {
      // Trunkeerimise kahtlus → fail-open (ära filtreeri midagi).
      nonEmptyHandles = null
    } else {
      const live = new Set<string>()
      for (const [h, c] of Object.entries(fd)) if ((c as number) > 0) live.add(h)
      if (live.size > 0) nonEmptyHandles = live
    }
  } catch {
    // fail-open: nonEmptyHandles jääb null → ükski kategooria ei filtreerita välja
  }

  try {
    // Categories (fetch in batches)
    let catOffset = 0
    const catLimit = 200
    let catHasMore = true
    while (catHasMore && Date.now() < deadline) {
      const catRes = await medusaFetch<{ product_categories: Array<{ handle: string }>; count: number }>(
        `/store/product-categories?limit=${catLimit}&offset=${catOffset}`
      )
      for (const cat of catRes.product_categories) {
        // REEGEL B: jäta count=0 kategooria välja (ainult kui facet-map õnnestus — fail-open).
        if (nonEmptyHandles && !nonEmptyHandles.has(cat.handle)) continue
        for (const locale of LOCALES) {
          entries.push({
            url: `${BASE_URL}/${locale}/kategooriad/${cat.handle}`,
            changeFrequency: "daily",
            priority: 0.7,
          })
        }
      }
      catOffset += catLimit
      catHasMore = catOffset < catRes.count
    }

    // Products (fetch in batches)
    let offset = 0
    const limit = 500
    let hasMore = true
    while (hasMore && Date.now() < deadline) {
      const prodRes = await medusaFetch<{ products: Array<{ handle: string; updated_at?: string; metadata?: Record<string, unknown> | null }>; count: number }>(
        `/store/products?region_id=${REGION_ID}&limit=${limit}&offset=${offset}&fields=handle,updated_at,metadata`
      )
      for (const p of prodRes.products) {
        for (const locale of LOCALES) {
          // Lokaliseeritud handle per keel (handle-lokaliseerimine 2027-01-02): sitemap kuvab
          // iga keeleversiooni KANOONILISE (lokaliseeritud) URL-i, mitte base handle'i. Puudu → base.
          const locHandle = (p.metadata?.[`handle_${locale}`] as string) || p.handle
          entries.push({
            url: `${BASE_URL}/${locale}/toode/${locHandle}`,
            lastModified: p.updated_at ? new Date(p.updated_at) : undefined,
            changeFrequency: "weekly",
            priority: 0.6,
          })
        }
      }
      offset += limit
      hasMore = offset < prodRes.count
    }
  } catch {
    // If Medusa is unavailable or times out, return whatever entries we have so far
  }

  return entries
}
