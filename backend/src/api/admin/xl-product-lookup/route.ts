/**
 * /admin/xl-product-lookup — B.4: toote-otsing + tarnija/hinna/marginaali rikastus (XL Admin).
 *
 * GET ?q=<SKU | EAN | nimi>&limit=<1..50>
 *
 * Tagastab iga leitud toote kohta:
 *   - supplier {slug,name}, supplier_sku, supplier_url (tarnija tootelehe-link), ean
 *   - sell_gross (müügihind, Medusa price SSoT, KM sees), cost_net (ostuhind, neto),
 *     margin + margin_source ('stored' autoriteetne | 'derived' arvutatud |
 *     'ambiguous' astme-piiril täpsustamata | 'unknown')
 *   - in_stock (Meili feed-tõde)
 *
 * KULU/MARGINAAL: kulu/MAP EI ole tootel salvestatud. Allikas:
 *   price_history.margin (autoriteetne, ~14%) → muidu pöördarvutus müügihinnast
 *   (deriveCostMargin). Astme-piiri kahemõttelisus → 'ambiguous', EI oleta (HARD RULE #16).
 *
 * AINULT LUGEMINE — ei kirjuta, ei lukusta. Auth: teenuskonto (medusaAdminFetch).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { deriveCostMargin } from "../../../lib/pricing-invert.js"
import { getSupplierInfo } from "../../../lib/supplier-info.js"
import { shopCurrency } from "../../../lib/site-profile.js"

function makeClient(): Client {
  if (process.env.DATABASE_URL) {
    return new Client({ connectionString: process.env.DATABASE_URL })
  }
  return new Client({
    host: process.env.PGHOST || "localhost",
    port: Number(process.env.PGPORT) || 5435,
    user: process.env.PGUSER || "xlmarket",
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || "xlmarket",
  })
}

async function withPg<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = makeClient()
  await c.connect()
  try {
    return await fn(c)
  } finally {
    await c.end()
  }
}

/** Meili feed-laoseis (in_stock) leitud SKU-dele — üks multi-search kutse. */
async function fetchStock(skus: string[]): Promise<Record<string, boolean>> {
  const host = process.env.MEILISEARCH_HOST || process.env.MEILI_HOST
  const key = process.env.MEILISEARCH_KEY || process.env.MEILI_MASTER_KEY
  const out: Record<string, boolean> = {}
  if (!host || !skus.length) return out
  try {
    const res = await fetch(`${host.replace(/\/$/, "")}/multi-search`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
      body: JSON.stringify({
        queries: skus.map((s) => ({
          indexUid: "products",
          q: s,
          limit: 1,
          attributesToRetrieve: ["sku", "in_stock"],
        })),
      }),
    })
    if (!res.ok) return out
    const data = (await res.json()) as { results?: { hits?: { sku?: string; in_stock?: boolean }[] }[] }
    for (const r of data.results || []) {
      const hit = r.hits?.[0]
      if (hit?.sku) out[hit.sku] = hit.in_stock === true
    }
  } catch {
    // Meili maas → laoseis teadmata (jätame välja), ei blokeeri otsingut.
  }
  return out
}

export async function GET(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  const actor = (req as any).auth_context?.actor_id
  if (!actor) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const q = String((req.query?.q ?? "")).trim()
  if (q.length < 2) {
    res.json({ ok: true, products: [], note: "Sisesta vähemalt 2 märki (SKU, EAN või nimi)." })
    return
  }
  const limit = Math.min(50, Math.max(1, Number(req.query?.limit) || 20))

  try {
    const rows = await withPg(async (c) => {
      const { rows } = await c.query(
        `WITH latest_ph AS (
           SELECT DISTINCT ON (variant_id) variant_id, margin, amount
           FROM price_history ORDER BY variant_id, changed_at DESC
         )
         SELECT p.id, p.title, p.handle, p.thumbnail, p.external_id, p.metadata,
                pv.id AS variant_id, pv.sku,
                pr.amount AS price_amount,
                lph.margin AS stored_margin
         FROM product p
         JOIN product_variant pv ON pv.product_id = p.id
         LEFT JOIN product_variant_price_set pvps ON pvps.variant_id = pv.id
         LEFT JOIN price pr ON pr.price_set_id = pvps.price_set_id AND pr.currency_code = $6
         LEFT JOIN latest_ph lph ON lph.variant_id = pv.id
         WHERE p.status = 'published'
           AND (
             pv.sku ILIKE $1
             OR pv.sku ILIKE $2
             OR p.metadata->>'vevor_upc' = $3
             OR p.title ILIKE $4
           )
         ORDER BY (pv.sku ILIKE $1) DESC, (p.metadata->>'vevor_upc' = $3) DESC, p.title
         LIMIT $5`,
        [q, `${q}%`, q, `%${q}%`, limit, shopCurrency()]
      )
      return rows as any[]
    })

    const skus = rows.map((r) => r.sku).filter(Boolean) as string[]
    const stock = await fetchStock(skus)

    const products = rows.map((r) => {
      const metadata = (r.metadata || {}) as Record<string, any>
      const supplier = getSupplierInfo(r.external_id, metadata, r.sku)
      const cm = deriveCostMargin(
        r.price_amount != null ? Number(r.price_amount) : null,
        r.stored_margin != null ? Number(r.stored_margin) : null
      )
      return {
        id: r.id,
        variant_id: r.variant_id,
        sku: r.sku,
        title: r.title,
        // ET nimi, mida klient poes näeb (SSoT getProductTitle). title jääb originaaliks (hõljuk).
        title_et: (metadata.title_et as string) || null,
        title_en_clean: (metadata.title_en_clean as string) || null,
        handle: r.handle,
        thumbnail: r.thumbnail,
        supplier: { slug: supplier.slug, name: supplier.name },
        supplier_sku: supplier.sku,
        supplier_url: supplier.productUrl,
        ean: (metadata.vevor_upc as string) || null,
        sell_gross: r.price_amount != null ? Number(r.price_amount) / 100 : null,
        cost_net: cm.cost_net,
        margin: cm.margin,
        margin_source: cm.source,
        in_stock: r.sku && r.sku in stock ? stock[r.sku] : null,
      }
    })

    res.json({ ok: true, products, count: products.length })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "lookup failed" })
  }
}
