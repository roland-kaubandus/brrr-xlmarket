/**
 * deals.ts — "Pakkumised" nähtavuse SSoT (Tarmo 2026-12-29).
 *
 * "Pakkumised"-link päises JA avalehe allahindlus-sisu kuvatakse AINULT siis,
 * kui PÄRIS (30-p hinnaajaloo põhjal, Omnibus) allahindlusega tooteid on
 * vähemalt DEALS_MIN_VISIBLE. Alla selle → peidus; ilmub ISE tagasi, kui
 * pakkumisi tekib (HARD RULE #6: masin otsustab, ohutu vaikimisi = peidus).
 *
 * Lävi on konfig-SSoT (üks koht). "-X%" tõde tuleb Meili `discount_pct`-ist,
 * mille index-meilisearch.mjs emiteerib AINULT tõese 30-p alanduse korral.
 */

const MEILI_HOST = process.env.MEILISEARCH_HOST || "http://127.0.0.1:7700"
const MEILI_KEY = process.env.MEILISEARCH_KEY || ""
const INDEX = "products"

/** Lävi: mitu päris-allahindlusega toodet peab olema, et "Pakkumised" nähtuks. */
export const DEALS_MIN_VISIBLE = 8

/**
 * Mitu kõlblikku toodet on PÄRIS allahindlusega (discount_pct > 0).
 * Fail-safe: viga/Meili maas → 0 (→ peidus, ohutu vaikimisi).
 * Cache 5 min — allahindlused ei muutu sekundis.
 */
export async function getDealsCount(): Promise<number> {
  try {
    const res = await fetch(`${MEILI_HOST}/indexes/${INDEX}/search`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${MEILI_KEY}`,
      },
      body: JSON.stringify({
        q: "",
        filter: "eligible = true AND discount_pct > 0",
        limit: 0,
      }),
      next: { revalidate: 300 },
    })
    if (!res.ok) return 0
    const data = (await res.json()) as { estimatedTotalHits?: number; totalHits?: number }
    return data.totalHits ?? data.estimatedTotalHits ?? 0
  } catch {
    return 0
  }
}

/** Kas "Pakkumised" (link + sisu) on nähtav? count >= lävi. */
export async function dealsVisible(): Promise<boolean> {
  return (await getDealsCount()) >= DEALS_MIN_VISIBLE
}
