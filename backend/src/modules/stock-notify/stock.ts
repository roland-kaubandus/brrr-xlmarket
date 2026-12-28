// Meili in_stock tõe-allikas backend-jobile (Moodul 10 dispatch).
// SAMA predikaat mis scripts/lib/feed-instock.mjs#fetchInStockIds (SSoT: Meili `in_stock=true`
// = isOosFromFeed = storefront-kaart + toote-API). Dubleeritud siin, sest scripts/*.mjs EI ole
// medusa build-kontekstis — loogika on identne (üks tõde: Meili in_stock), mitte uus predikaat.
//
// FAIL-LOUD (HARD #5): Meili maas / tühi vastus → viskab → job katkeb + Telegram, ootel-read
// JÄÄVAD ootele (notified_at NULL) → järgmine jooks proovib uuesti. Parem kui vale teade.

const MEILI_HOST = (process.env.MEILISEARCH_HOST || "http://meili:7700").replace(/\/+$/, "")
const MEILI_KEY = process.env.MEILISEARCH_KEY || ""
const INDEX = "products"
const PAGE = 1000

// Tagastab Set<string> — Meili in_stock=true toodete id-d (Meili doc.id === Medusa product.id).
export async function fetchInStockIds(): Promise<Set<string>> {
  if (!MEILI_KEY) throw new Error("MEILISEARCH_KEY puudub — stock-notify ei saa in_stock tõde lugeda")
  const ids = new Set<string>()
  for (let offset = 0; ; offset += PAGE) {
    const res = await fetch(`${MEILI_HOST}/indexes/${INDEX}/search`, {
      method: "POST",
      headers: { Authorization: `Bearer ${MEILI_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ q: "", filter: ["in_stock = true"], limit: PAGE, offset, attributesToRetrieve: ["id"] }),
    })
    if (!res.ok) throw new Error(`Meili in_stock päring HTTP ${res.status}`)
    const data = (await res.json()) as { hits?: { id?: string }[] }
    const hits = data.hits || []
    for (const h of hits) if (h.id) ids.add(String(h.id))
    if (hits.length < PAGE) break
  }
  if (ids.size === 0) {
    throw new Error("Meili tagastas 0 in_stock toodet — kahtlane (indeks tühi?). Dispatch katkestatud.")
  }
  return ids
}
