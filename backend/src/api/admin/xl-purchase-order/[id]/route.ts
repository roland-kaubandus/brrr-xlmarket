/**
 * /admin/xl-purchase-order/:id — üksik ostutellimus (Järk 2b).
 *
 * GET   → { ok, order }
 * PATCH { status? , add_line?:{variant_id, sku?, qty_ordered, expected_cost_net_cents?} }
 *        → muuda staatust ja/või lisa rida. { ok, order }
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { addLine, getPurchaseOrder, setStatus, type PoStatus } from "../../../../lib/purchase-order.js"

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

export async function GET(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const id = (req.params as Record<string, string>).id
  try {
    const order = await withPg((c) => getPurchaseOrder(c, id))
    if (!order) {
      res.status(404).json({ ok: false, error: "Tellimust ei leitud" })
      return
    }
    res.json({ ok: true, order })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "po get failed" })
  }
}

export async function PATCH(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const id = (req.params as Record<string, string>).id
  const body = (req.body ?? {}) as Record<string, any>
  const nextStatus = body.status != null ? (String(body.status).trim() as PoStatus) : null
  const addLineBody = body.add_line && typeof body.add_line === "object" ? body.add_line : null
  try {
    const order = await withPg(async (c) => {
      await c.query("BEGIN")
      try {
        const existing = await getPurchaseOrder(c, id)
        if (!existing) throw new Error("__notfound__")
        if (addLineBody) {
          const variantId = String(addLineBody.variant_id ?? "").trim()
          if (!variantId) throw new Error("add_line: variant_id kohustuslik")
          await addLine(c, id, {
            variantId,
            sku: addLineBody.sku != null ? String(addLineBody.sku).trim() || null : null,
            qtyOrdered: Math.round(Number(addLineBody.qty_ordered ?? 0)),
            expectedCostNetCents:
              addLineBody.expected_cost_net_cents != null && addLineBody.expected_cost_net_cents !== ""
                ? Math.round(Number(addLineBody.expected_cost_net_cents))
                : null,
          })
        }
        if (nextStatus) {
          await setStatus(c, id, nextStatus)
        }
        const out = await getPurchaseOrder(c, id)
        await c.query("COMMIT")
        return out
      } catch (e) {
        await c.query("ROLLBACK")
        throw e
      }
    })
    res.json({ ok: true, order })
  } catch (e) {
    const msg = e instanceof Error ? e.message : "po patch failed"
    if (msg === "__notfound__") {
      res.status(404).json({ ok: false, error: "Tellimust ei leitud" })
      return
    }
    res.status(400).json({ ok: false, error: msg })
  }
}
