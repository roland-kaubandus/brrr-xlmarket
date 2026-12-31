/**
 * /admin/xl-purchase-order/:id/receive — PO vastuvõtt (Järk 2b).
 *
 * POST { actor?, lines:[{line_id, qty, actual_cost_net_cents}] }
 *        → iga rida: kogus + tegelik soetushind → xl_stock_movement(receive) → kaalutud keskmine.
 *        qty_received uueneb; kõik read täis → status 'received'. { ok, order }
 *
 * Osaline vastuvõtt lubatud (qty < qty_ordered). qty<=0 rida vahele jäetakse.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { receivePurchaseOrder, type ReceiveLineInput } from "../../../../../lib/purchase-order.js"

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

async function withPg<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = makeClient()
  await c.connect()
  try {
    return await fn(c)
  } finally {
    await c.end()
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const id = (req.params as Record<string, string>).id
  const body = (req.body ?? {}) as Record<string, any>
  const actor = body.actor != null ? String(body.actor).trim() || null : null
  const rawLines = Array.isArray(body.lines) ? body.lines : []
  if (rawLines.length === 0) {
    res.status(400).json({ ok: false, error: "lines kohustuslik (vähemalt üks rida)" })
    return
  }
  const receives: ReceiveLineInput[] = []
  for (const l of rawLines) {
    const lineId = String(l?.line_id ?? "").trim()
    if (!lineId) {
      res.status(400).json({ ok: false, error: "iga vastuvõtu-real peab olema line_id" })
      return
    }
    receives.push({
      lineId,
      qty: Math.round(Number(l?.qty ?? 0)),
      actualCostNetCents: Math.round(Number(l?.actual_cost_net_cents ?? 0)),
    })
  }
  try {
    const order = await withPg(async (c) => {
      await c.query("BEGIN")
      try {
        const out = await receivePurchaseOrder(c, id, receives, actor)
        await c.query("COMMIT")
        return out
      } catch (e) {
        await c.query("ROLLBACK")
        throw e
      }
    })
    res.json({ ok: true, order })
  } catch (e) {
    const msg = e instanceof Error ? e.message : "po receive failed"
    const status = msg.includes("ei leitud") ? 404 : 400
    res.status(status).json({ ok: false, error: msg })
  }
}
