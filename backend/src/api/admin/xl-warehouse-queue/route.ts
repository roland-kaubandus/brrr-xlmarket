/**
 * /admin/xl-warehouse-queue — RMA F2 lao-vaade (saatuse-järgi ootenimekirjad).
 *
 * GET  → { ok, groups: { [disposition]: { items[], count, qty, cost_net_cents } }, totals }
 *          disposition IS NOT NULL AND disposition_done = false. Grupeeritud saatuse järgi.
 *          Väärtus = HINNANGULINE cost_net (müügihinnast pöördteisendatud, cost-estimate.ts) — "≈".
 * POST { return_id, done:boolean }  → märgi käideldud (done=true, done_at=now) või undo (done=false).
 *
 * Andmemudel JUBA olemas (017/018): disposition / disposition_done / disposition_at / disposition_done_at.
 * Auth: teenuskonto (actor_id). Kirjutamine logitakse storefront-proxy's (logAction).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { DISPOSITION_CODES } from "../../../lib/return-taxonomy.js"
import { deriveCostNetCents } from "../../../lib/cost-estimate.js"
import { insertMovement, undoBatch } from "../../../lib/stock-ledger.js"
import { activeWarehouseLocationId } from "../../../lib/site-profile.js"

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

type QueueRow = {
  return_id: string
  order_id: string
  disposition: string
  disposition_condition: string | null
  disposition_detail: string | null
  disposition_at: string | null
  disposition_by: string | null
  note: string | null
  return_display_id: number | null
  received_at: string | null
  order_display_id: number | null
  product_title: string | null
  line_title: string | null
  sku: string | null
  variant_id: string | null
  title_et: string | null
  title_en_clean: string | null
  quantity: string | number
  gross_cents: string | number
}

export async function GET(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  try {
    const rows = await withPg(async (c) => {
      const { rows } = await c.query<QueueRow>(
        `SELECT rr.return_id, rr.order_id, rr.disposition, rr.disposition_condition, rr.disposition_detail,
                rr.disposition_at, rr.disposition_by, rr.note,
                r.display_id AS return_display_id, r.received_at,
                o.display_id AS order_display_id,
                oli.product_title, oli.title AS line_title,
                oli.variant_sku AS sku, oli.variant_id AS variant_id,
                p.metadata->>'title_et' AS title_et,
                p.metadata->>'title_en_clean' AS title_en_clean,
                ri.quantity, oli.unit_price AS gross_cents
           FROM xl_return_review rr
           JOIN "return" r ON r.id = rr.return_id AND r.deleted_at IS NULL
           JOIN "order" o ON o.id = rr.order_id
           JOIN return_item ri ON ri.return_id = rr.return_id AND ri.deleted_at IS NULL
           JOIN order_line_item oli ON oli.id = ri.item_id
           LEFT JOIN product p ON p.id = oli.product_id AND p.deleted_at IS NULL
          WHERE rr.disposition IS NOT NULL AND rr.disposition_done = false
          ORDER BY rr.disposition, rr.disposition_at ASC NULLS LAST`
      )
      return rows
    })

    const now = Date.now()
    // Grupeeri saatuse järgi; iga rida = üks tagastatud toote-rida.
    const groups: Record<
      string,
      { items: any[]; count: number; qty: number; cost_net_cents: number }
    > = {}
    for (const code of DISPOSITION_CODES) groups[code] = { items: [], count: 0, qty: 0, cost_net_cents: 0 }

    for (const r of rows) {
      const code = r.disposition
      if (!groups[code]) groups[code] = { items: [], count: 0, qty: 0, cost_net_cents: 0 }
      const qty = Number(r.quantity) || 0
      const grossCents = Number(r.gross_cents) || 0
      const unitCostNet = deriveCostNetCents(grossCents)
      const lineCostNet = unitCostNet * qty
      const ageDays =
        r.disposition_at != null
          ? Math.floor((now - new Date(r.disposition_at).getTime()) / 86400000)
          : null
      groups[code].items.push({
        return_id: r.return_id,
        order_id: r.order_id,
        return_display_id: r.return_display_id,
        order_display_id: r.order_display_id,
        product_title: r.product_title || r.line_title || "—",
        // ET nimi klient-poes-vaates (SSoT getProductTitle); originaal jääb product_title'is (hõljuk).
        title_et: r.title_et,
        title_en_clean: r.title_en_clean,
        sku: r.sku,
        quantity: qty,
        disposition_condition: r.disposition_condition,
        disposition_detail: r.disposition_detail,
        disposition_at: r.disposition_at,
        disposition_by: r.disposition_by,
        received_at: r.received_at,
        note: r.note,
        age_days: ageDays,
        gross_cents: grossCents,
        unit_cost_net_cents: unitCostNet,
        line_cost_net_cents: lineCostNet,
      })
      groups[code].count += 1
      groups[code].qty += qty
      groups[code].cost_net_cents += lineCostNet
    }

    const totals = {
      count: rows.length,
      cost_net_cents: Object.values(groups).reduce((s, g) => s + g.cost_net_cents, 0),
    }
    // Hoiatuse läved (config SSoT env; vaikimisi 300 € / 60 p) — UI märgib samad read kui öine job.
    const thresholds = {
      eur: Number(process.env.RMA_QUEUE_ALERT_EUR) || 300,
      days: Number(process.env.RMA_QUEUE_ALERT_DAYS) || 60,
    }
    res.json({ ok: true, groups, totals, thresholds, value_basis: "cost_net_estimate" })
  } catch (e) {
    const msg = e instanceof Error ? e.message : "read failed"
    // Tabel puudu → selge juhis (nagu teised xl_* route'id).
    if (/relation .*xl_return_review.* does not exist/i.test(msg)) {
      res.status(500).json({
        ok: false,
        error: "xl_return_review tabel puudub — jooksuta scripts/migrations/017+018+022",
      })
      return
    }
    res.status(500).json({ ok: false, error: msg })
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const body = (req.body || {}) as { return_id?: string; done?: boolean }
  const returnId = String(body.return_id ?? "").trim()
  if (!returnId) {
    res.status(400).json({ ok: false, error: "return_id required" })
    return
  }
  const done = body.done === true // vaikimisi false (undo), true = käideldud
  try {
    const result = await withPg(async (c) => {
      await c.query("BEGIN")
      try {
        const { rows } = await c.query(
          `UPDATE xl_return_review
              SET disposition_done = $2,
                  disposition_done_at = CASE WHEN $2 THEN now() ELSE NULL END,
                  updated_at = now()
            WHERE return_id = $1 AND disposition IS NOT NULL
          RETURNING return_id, disposition, disposition_done, disposition_done_at`,
          [returnId, done]
        )
        const row = rows[0] || null
        if (!row) {
          await c.query("ROLLBACK")
          return { row: null, restocked: 0 }
        }

        // RESTOCK → OMA LADU (Järk 2c): disposition='restock' + done=true → kaup füüsiliselt
        // tagasi riiulil → POSITIIVNE 'return' liikumine pearaamatusse (qty_on_hand tõuseb).
        // done=false (undo "käideldud") → undo return batch (kaup riiulilt maha). Idempotentne.
        // Hind null: tagastatud kaup, avg jääb muutmata (müük oli juba — ei re-kuluta). HARD #5.
        let restocked = 0
        if (row.disposition === "restock") {
          const locationId = activeWarehouseLocationId()
          if (!locationId) throw new Error("oma ladu seadistamata (site-profile warehouse puudub)")
          if (done) {
            // Idempotentsus: kas sellele tagastusele juba mitte-undone 'return' liikumine?
            const { rows: ex } = await c.query<{ n: string }>(
              `SELECT COUNT(*) AS n FROM xl_stock_movement
                WHERE batch_id = $1 AND reason = 'return' AND undone_at IS NULL`,
              [returnId]
            )
            if (Number(ex[0]?.n ?? 0) === 0) {
              const { rows: lines } = await c.query<{ variant_id: string | null; sku: string | null; quantity: string | number }>(
                `SELECT oli.variant_id, oli.variant_sku AS sku, ri.quantity
                   FROM return_item ri
                   JOIN order_line_item oli ON oli.id = ri.item_id
                  WHERE ri.return_id = $1 AND ri.deleted_at IS NULL`,
                [returnId]
              )
              for (const l of lines) {
                const qty = Math.max(0, Math.floor(Number(l.quantity) || 0))
                if (!l.variant_id || qty <= 0) continue
                await insertMovement(c, {
                  variantId: String(l.variant_id),
                  sku: l.sku ? String(l.sku) : null,
                  locationId,
                  delta: qty,
                  reason: "return",
                  ref: returnId,
                  batchId: returnId,
                  unitCostNetCents: null,
                  actor: "warehouse-queue-restock",
                  note: `Tagastus ${returnId} müüki tagasi (${qty} tk)`,
                })
                restocked += qty
              }
            }
          } else {
            restocked = -(await undoBatch(c, returnId, "warehouse-queue-restock-undo"))
          }
        }

        await c.query("COMMIT")
        return { row, restocked }
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {})
        throw e
      }
    })
    if (!result.row) {
      res.status(404).json({ ok: false, error: "Tagastust ei leitud või saatus puudub" })
      return
    }
    res.json({ ok: true, review: result.row, restocked: result.restocked })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "write failed" })
  }
}
