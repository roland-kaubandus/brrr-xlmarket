/**
 * /admin/xl-purchase-order — Ostutellimused (Järk 2b).
 *
 * GET  ?status=&limit= → { ok, orders:[{...PO, lines:[...]}] }
 * POST { supplier_slug?, reference?, note?, actor?, lines:[{variant_id, sku?, qty_ordered, expected_cost_net_cents?}] }
 *        → loo draft PO koos ridadega. { ok, order }
 *
 * Auth: teenuskonto (actor_id). Kirjutamine logitakse storefront-proxy's (logAction).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import {
  createPurchaseOrder,
  listPurchaseOrders,
  type PoLineInput,
  type PoStatus,
} from "../../../lib/purchase-order.js"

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
  const status = (String(req.query?.status ?? "").trim() || null) as PoStatus | null
  const limit = Number(req.query?.limit) || 100
  try {
    const orders = await withPg((c) => listPurchaseOrders(c, { status, limit }))
    res.json({ ok: true, orders })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "po list failed" })
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const body = (req.body ?? {}) as Record<string, any>
  const rawLines = Array.isArray(body.lines) ? body.lines : []
  const lines: PoLineInput[] = []
  for (const l of rawLines) {
    const variantId = String(l?.variant_id ?? "").trim()
    if (!variantId) {
      res.status(400).json({ ok: false, error: "iga real peab olema variant_id" })
      return
    }
    lines.push({
      variantId,
      sku: l?.sku != null ? String(l.sku).trim() || null : null,
      qtyOrdered: Math.round(Number(l?.qty_ordered ?? 0)),
      expectedCostNetCents:
        l?.expected_cost_net_cents != null && l.expected_cost_net_cents !== ""
          ? Math.round(Number(l.expected_cost_net_cents))
          : null,
    })
  }
  try {
    const order = await withPg(async (c) => {
      await c.query("BEGIN")
      try {
        const po = await createPurchaseOrder(c, {
          supplierSlug: body.supplier_slug != null ? String(body.supplier_slug).trim() || null : null,
          reference: body.reference != null ? String(body.reference).trim() || null : null,
          note: body.note != null ? String(body.note).trim() || null : null,
          actor: body.actor != null ? String(body.actor).trim() || null : null,
          lines,
        })
        await c.query("COMMIT")
        return po
      } catch (e) {
        await c.query("ROLLBACK")
        throw e
      }
    })
    res.json({ ok: true, order })
  } catch (e) {
    res.status(400).json({ ok: false, error: e instanceof Error ? e.message : "po create failed" })
  }
}
