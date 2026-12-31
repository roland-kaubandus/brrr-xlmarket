/**
 * /admin/xl-stock/history — Ühe variandi liikumis-ajalugu (Järk 2a, undo-nupu jaoks).
 *
 * GET ?variant_id=<id>&limit=<1..200>
 *   → { ok, movements:[{id, delta, reason, ref, unit_cost_net_cents, actor, note, batch_id,
 *        created_at, undone_at, undone_by}] } (uuemad ees). Näitab ka undone ridu (hall + undo-märge).
 * Auth: teenuskonto. Ainult lugemine.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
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
  const variantId = String(req.query?.variant_id ?? "").trim()
  if (!variantId) {
    res.status(400).json({ ok: false, error: "variant_id kohustuslik" })
    return
  }
  const limit = Math.min(200, Math.max(1, Number(req.query?.limit) || 100))
  const locationId = activeWarehouseLocationId()
  const c = makeClient()
  await c.connect()
  try {
    const { rows } = await c.query(
      `SELECT id, delta, reason, ref, unit_cost_net_cents, actor, note, batch_id,
              created_at, undone_at, undone_by
         FROM xl_stock_movement
        WHERE variant_id = $1 AND location_id = $2
        ORDER BY created_at DESC, id DESC
        LIMIT $3`,
      [variantId, locationId, limit]
    )
    res.json({ ok: true, movements: rows })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "history failed" })
  } finally {
    await c.end()
  }
}
