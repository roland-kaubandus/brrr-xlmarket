/**
 * /admin/xl-stock/undo — Oma-lao liikumise/batch'i undo (Järk 2a, HARD #6).
 *
 * POST { movement_id }          → üks liikumine undone + recompute.
 * POST { batch_id }             → terve CSV-import undone + recompute igale puudutatud variandile.
 * Undo = undone_at märge (rida EI kustutata, audit). Idempotentne. Transaktsioonis.
 * Auth: teenuskonto. Kirjutamine logitakse storefront-proxy's.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { undoMovement, undoBatch } from "../../../../lib/stock-ledger.js"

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
  const actorId = (req as any).auth_context?.actor_id
  if (!actorId) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const body = (req.body ?? {}) as Record<string, any>
  const movementId = body.movement_id != null ? String(body.movement_id).trim() : ""
  const batchId = body.batch_id != null ? String(body.batch_id).trim() : ""
  const undoneBy = body.actor != null ? String(body.actor).trim() || "xl-admin" : "xl-admin"
  if (!movementId && !batchId) {
    res.status(400).json({ ok: false, error: "movement_id või batch_id kohustuslik" })
    return
  }

  const c = makeClient()
  await c.connect()
  try {
    await c.query("BEGIN")
    try {
      if (batchId) {
        const n = await undoBatch(c, batchId, undoneBy)
        await c.query("COMMIT")
        res.json({ ok: true, undone: n, kind: "batch" })
        return
      }
      const state = await undoMovement(c, movementId, undoneBy)
      if (!state) {
        await c.query("ROLLBACK")
        res.status(404).json({ ok: false, error: "liikumist ei leitud" })
        return
      }
      await c.query("COMMIT")
      res.json({ ok: true, state, kind: "single" })
    } catch (e) {
      await c.query("ROLLBACK")
      throw e
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : "undo failed"
    res.status(msg.includes("negatiivne") ? 400 : 500).json({ ok: false, error: msg })
  } finally {
    await c.end()
  }
}
