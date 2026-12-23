/**
 * /admin/xl-order-cost-backfill — cost_net SNAPSHOT backfill vanadele tellimustele (Tarmo 2026-12-23).
 *
 * POST { dry?: boolean }
 *   → { ok, dry, candidates, result:{written,exact,estimated,skipped} }
 *
 * SAMA transform mis order.placed hook (HARD RULE #5 — snapshotOrderLineCost SSoT), aga
 * forceEstimated=true → kõik backfillitud read märgitakse "≈ hinnanguline" (ei tea, kas
 * price_history.margin oli sama tellimuse-hetkel; müügihind ise on ajalooline order_line_item).
 * skipExisting=true → idempotent (ei kirjuta üle juba-snapshotitud ridu).
 *
 * AINULT teenuskonto (actor_id). DB-write → käivita stack-luku all (host trigger hoiab lukku).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { snapshotOrderLineCost, type LineInput } from "../../../lib/order-cost-snapshot.js"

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
  const body = (req.body || {}) as { dry?: unknown }
  const dry = body.dry === true || String(body.dry) === "true"

  const c = makeClient()
  await c.connect()
  try {
    // order_item on VERSIONEERITUD (sama item_id → mitu versiooni-rida) → DISTINCT ON uusim
    // versioon, muidu join paisutab (67 rida → 139). order_id on versioonide üleselt sama.
    const { rows } = await c.query(
      `SELECT DISTINCT ON (oli.id)
              oli.id AS line_item_id, oit.order_id, oli.variant_id,
              oli.unit_price AS sell_gross_cents, oit.quantity
       FROM order_line_item oli
       JOIN order_item oit ON oit.item_id = oli.id
       LEFT JOIN xl_order_line_cost x ON x.line_item_id = oli.id
       WHERE x.line_item_id IS NULL
       ORDER BY oli.id, oit.version DESC`
    )
    const lines: LineInput[] = (rows as any[]).map((r) => ({
      line_item_id: String(r.line_item_id),
      order_id: String(r.order_id),
      variant_id: r.variant_id ? String(r.variant_id) : null,
      sell_gross_cents: r.sell_gross_cents != null ? Math.round(Number(r.sell_gross_cents)) : null,
      quantity: r.quantity != null ? Number(r.quantity) : null,
    }))

    if (dry) {
      res.json({ ok: true, dry: true, candidates: lines.length, result: null })
      return
    }

    const result = await snapshotOrderLineCost(c, lines, { forceEstimated: true, skipExisting: true })
    res.json({ ok: true, dry: false, candidates: lines.length, result })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "backfill failed" })
  } finally {
    await c.end()
  }
}
