/**
 * /admin/xl-order-enrich — B.6 samm 2: tellimuse ridade TARNIJA/KULU/MARGINAAL rikastus.
 *
 * POST { variant_ids: string[] }  (max 200)
 *   → { ok, enrich: { [variant_id]: {
 *         supplier:{slug,name}, supplier_sku, supplier_url, ean,
 *         sell_gross, cost_net, margin, margin_source } } }
 *
 * Taaskasutab B.4 SSoT-i: getSupplierInfo (bränd-agnostiline) + deriveCostMargin
 * (price_history.margin autoriteetne → muidu pöördarvutus). SAMA loogika kui
 * /admin/xl-product-lookup — üks tõde (HARD RULE #5), ainult eri sisend (variant_id'd).
 *
 * AINULT LUGEMINE. Auth: teenuskonto (actor_id nõutav).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { deriveCostMargin } from "../../../lib/pricing-invert.js"
import { getSupplierInfo } from "../../../lib/supplier-info.js"

function makeClient(): Client {
  if (process.env.DATABASE_URL) return new Client({ connectionString: process.env.DATABASE_URL })
  return new Client({
    host: process.env.PGHOST || "localhost",
    port: Number(process.env.PGPORT) || 5435,
    user: process.env.PGUSER || "xlmarket",
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || "xlmarket",
  })
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  const actor = (req as any).auth_context?.actor_id
  if (!actor) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const body = (req.body || {}) as { variant_ids?: unknown }
  const ids = Array.isArray(body.variant_ids)
    ? [...new Set(body.variant_ids.map((v) => String(v)).filter(Boolean))].slice(0, 200)
    : []
  if (!ids.length) {
    res.json({ ok: true, enrich: {} })
    return
  }

  const c = makeClient()
  await c.connect()
  try {
    const { rows } = await c.query(
      `WITH latest_ph AS (
         SELECT DISTINCT ON (variant_id) variant_id, margin, amount
         FROM price_history WHERE variant_id = ANY($1) ORDER BY variant_id, changed_at DESC
       )
       SELECT pv.id AS variant_id, pv.sku,
              p.external_id, p.metadata,
              pr.amount AS price_amount,
              lph.margin AS stored_margin
       FROM product_variant pv
       JOIN product p ON p.id = pv.product_id
       LEFT JOIN product_variant_price_set pvps ON pvps.variant_id = pv.id
       LEFT JOIN price pr ON pr.price_set_id = pvps.price_set_id AND pr.currency_code = 'eur'
       LEFT JOIN latest_ph lph ON lph.variant_id = pv.id
       WHERE pv.id = ANY($1)`,
      [ids]
    )

    const enrich: Record<string, unknown> = {}
    for (const r of rows as any[]) {
      const metadata = (r.metadata || {}) as Record<string, any>
      const supplier = getSupplierInfo(r.external_id, metadata, r.sku)
      const cm = deriveCostMargin(
        r.price_amount != null ? Number(r.price_amount) : null,
        r.stored_margin != null ? Number(r.stored_margin) : null
      )
      enrich[r.variant_id] = {
        supplier: { slug: supplier.slug, name: supplier.name },
        supplier_sku: supplier.sku,
        supplier_url: supplier.productUrl,
        ean: (metadata.vevor_upc as string) || null,
        sell_gross: r.price_amount != null ? Number(r.price_amount) / 100 : null,
        cost_net: cm.cost_net,
        margin: cm.margin,
        margin_source: cm.source,
      }
    }
    res.json({ ok: true, enrich })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "enrich failed" })
  } finally {
    await c.end()
  }
}
