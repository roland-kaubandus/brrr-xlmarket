/**
 * /admin/xl-stock/route-preview — "oma enne dropshippi" marsruut ühe SKU + koguse kohta (Järk 2c).
 *
 * GET ?sku=&qty=  → { ok, sku, own_qty, avg_cost_net_cents, route:"own"|"dropship",
 *                     own_portion, dropship_portion }
 * Puhas lugemine (ei kirjuta) — routeLine SSoT deterministlik test (smoke). Auth: teenuskonto.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { ownStockBySku, routeLine } from "../../../../lib/own-stock.js"
import { activeWarehouseLocationId } from "../../../../lib/site-profile.js"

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

export async function GET(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const q = (req.query || {}) as Record<string, string>
  const sku = String(q.sku ?? "").trim()
  const qty = Math.max(0, Math.floor(Number(q.qty ?? 1) || 1))
  if (!sku) {
    res.status(400).json({ ok: false, error: "sku required" })
    return
  }
  const c = makeClient()
  await c.connect()
  try {
    const locationId = activeWarehouseLocationId() || null
    const { qty: ownQty, avgCostNetCents } = await ownStockBySku(c, sku, locationId)
    const r = routeLine(ownQty, qty)
    res.json({
      ok: true,
      sku,
      requested: qty,
      own_qty: ownQty,
      avg_cost_net_cents: avgCostNetCents,
      route: r.route,
      own_portion: r.ownPortion,
      dropship_portion: r.dropshipPortion,
    })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "read failed" })
  } finally {
    await c.end()
  }
}
