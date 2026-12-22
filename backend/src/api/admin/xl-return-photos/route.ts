/**
 * /admin/xl-return-photos — kliendi tagastuse fotode kirjed (TASK 2, viil 6).
 *
 * GET ?order_id=<id>        → { ok, photos: [{ return_id, object_key, bucket, content_type, bytes, created_at }] }
 * GET ?return_id=<id>       → sama, ühe tagastuse kohta
 *
 * Tagastab AINULT viited (object_key + bucket) — MITTE allalaetavaid URL-e. Storefront-proxy
 * (/api/admin/orders/return-photos) genereerib ajutised signeeritud URL-id (getPrivateSignedUrl),
 * sest fotod on PRIVAATSES bucketis (isikuandmed — aadressid, näod, kodu).
 *
 * Auth: teenuskonto (actor_id). Lugemine logitakse storefront-proxy's (logAction).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"

const PHOTO_COLS = "id, return_id, order_id, object_key, bucket, content_type, bytes, created_at"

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
  const orderId = String(req.query?.order_id ?? "").trim()
  const returnId = String(req.query?.return_id ?? "").trim()
  if (!orderId && !returnId) {
    res.json({ ok: true, photos: [] })
    return
  }
  try {
    const rows = await withPg(async (c) => {
      if (returnId) {
        const { rows } = await c.query(
          `SELECT ${PHOTO_COLS} FROM xl_return_photo WHERE return_id = $1 ORDER BY created_at ASC`,
          [returnId]
        )
        return rows
      }
      const { rows } = await c.query(
        `SELECT ${PHOTO_COLS} FROM xl_return_photo WHERE order_id = $1 ORDER BY created_at ASC`,
        [orderId]
      )
      return rows
    })
    res.json({ ok: true, photos: rows })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "read failed" })
  }
}
