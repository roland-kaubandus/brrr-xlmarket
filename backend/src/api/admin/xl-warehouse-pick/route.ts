/**
 * /admin/xl-warehouse-pick — Järk 2d: OMA-LAO PAKKIMISNIMEKIRI (pick list).
 *
 * GET → tellimused, millel on OMA-LAOST müüdud ridu (2c 'sale' pearaamat, undone_at IS NULL)
 *       JA mis EI OLE veel täielikult väljastatud. Iga tellimuse kohta oma-lao read
 *       {line_id, sku, variant_id, own_qty, line_qty, fulfilled_qty, pick_qty}.
 *
 * SSoT: 'sale' pearaamat (xl_stock_movement, batch_id=order, reason='sale') = AINUS tõde,
 * mis müüdi oma laost (2c order-stock.ts). Väljastus-staatus = order-status.ts SQL (order_item
 * jooksval versioonil). line_id = order_item.item_id = order_line_item.id (dispatch fulfillib
 * selle id järgi). pick_qty = min(own_qty, remaining) — ainult veel-väljastamata oma kogus.
 *
 * Auth: teenuskonto (actor_id); roll + logAction = storefront-proxy (admin|ladu). Fail-loud.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"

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

function authed(req: MedusaRequest): boolean {
  return Boolean((req as any).auth_context?.actor_id)
}

const SQL_PICK = `
  WITH own AS (
    SELECT batch_id AS order_id, variant_id, sku, SUM(ABS(delta))::int AS own_qty
    FROM xl_stock_movement
    WHERE reason = 'sale' AND undone_at IS NULL
    GROUP BY batch_id, variant_id, sku
  ),
  lines AS (
    SELECT oi.order_id,
           oi.item_id AS line_id,
           oli.variant_id,
           oli.variant_sku,
           oli.product_title,
           oi.quantity::int AS line_qty,
           oi.fulfilled_quantity::int AS fulfilled_qty
    FROM order_item oi
    JOIN "order" o ON o.id = oi.order_id AND o.version = oi.version
    JOIN order_line_item oli ON oli.id = oi.item_id
    WHERE oi.deleted_at IS NULL
  )
  SELECT o.id AS order_id,
         o.display_id,
         o.created_at,
         l.line_id,
         COALESCE(l.variant_sku, own.sku) AS sku,
         l.variant_id,
         l.product_title,
         own.own_qty,
         l.line_qty,
         l.fulfilled_qty,
         LEAST(own.own_qty, GREATEST(l.line_qty - l.fulfilled_qty, 0))::int AS pick_qty
  FROM own
  JOIN lines l ON l.order_id = own.order_id AND l.variant_id = own.variant_id
  JOIN "order" o ON o.id = own.order_id AND o.deleted_at IS NULL
  ORDER BY o.created_at ASC, o.id, l.line_id`

type PickRow = {
  order_id: string
  display_id: number | null
  created_at: string
  line_id: string
  sku: string | null
  variant_id: string | null
  product_title: string | null
  own_qty: number
  line_qty: number
  fulfilled_qty: number
  pick_qty: number
}

type PickOrder = {
  order_id: string
  display_id: number | null
  created_at: string
  own_units_total: number
  pick_units_total: number
  items: {
    line_id: string
    sku: string | null
    variant_id: string | null
    product_title: string | null
    own_qty: number
    line_qty: number
    fulfilled_qty: number
    pick_qty: number
  }[]
}

export async function GET(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!authed(req)) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const client = makeClient()
  try {
    await client.connect()
    const { rows } = await client.query<PickRow>(SQL_PICK)
    const byOrder = new Map<string, PickOrder>()
    for (const r of rows) {
      let o = byOrder.get(r.order_id)
      if (!o) {
        o = {
          order_id: r.order_id,
          display_id: r.display_id,
          created_at: r.created_at,
          own_units_total: 0,
          pick_units_total: 0,
          items: [],
        }
        byOrder.set(r.order_id, o)
      }
      o.own_units_total += Number(r.own_qty) || 0
      o.pick_units_total += Number(r.pick_qty) || 0
      o.items.push({
        line_id: r.line_id,
        sku: r.sku,
        variant_id: r.variant_id,
        product_title: r.product_title,
        own_qty: Number(r.own_qty) || 0,
        line_qty: Number(r.line_qty) || 0,
        fulfilled_qty: Number(r.fulfilled_qty) || 0,
        pick_qty: Number(r.pick_qty) || 0,
      })
    }
    // Ainult tellimused, kus on veel midagi oma laost pakkida (pick_qty > 0 vähemalt ühel real).
    const orders = [...byOrder.values()].filter((o) => o.pick_units_total > 0)
    res.json({ ok: true, orders, count: orders.length })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "pick-list failed" })
  } finally {
    await client.end().catch(() => {})
  }
}
