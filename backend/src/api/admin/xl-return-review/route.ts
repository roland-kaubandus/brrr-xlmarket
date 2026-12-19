/**
 * /admin/xl-return-review — B.6 samm 2: tagastuse ülevaatuse linnukesed (vastab/seisukord).
 *
 * GET  ?order_id=<id>            → { ok, reviews: { [return_id]: {matches,condition_ok,note,reviewed_by,reviewed_at} } }
 * GET  ?return_ids=a,b,c         → sama, konkreetsete tagastuste kohta
 * POST { return_id, order_id?, matches?, condition_ok?, note? }  → upsert üks tagastus
 *
 * "saabus" EI ole siin — see on Medusa native return.received_at (kreeditarve käivitub sellest).
 * Siin on AINULT admin-hinnangu lipud. Samm 3 (auto-refund) loeb `matches=true` siit.
 *
 * Auth: teenuskonto (actor_id). Kirjutamine logitakse storefront-proxy's (logAction, B.5).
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
  const returnIds = String(req.query?.return_ids ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
  if (!orderId && !returnIds.length) {
    res.json({ ok: true, reviews: {} })
    return
  }
  try {
    const rows = await withPg(async (c) => {
      if (returnIds.length) {
        const { rows } = await c.query(
          `SELECT return_id, matches, condition_ok, note, reviewed_by, reviewed_role, reviewed_at
           FROM xl_return_review WHERE return_id = ANY($1)`,
          [returnIds]
        )
        return rows
      }
      const { rows } = await c.query(
        `SELECT return_id, matches, condition_ok, note, reviewed_by, reviewed_role, reviewed_at
         FROM xl_return_review WHERE order_id = $1`,
        [orderId]
      )
      return rows
    })
    const reviews: Record<string, unknown> = {}
    for (const r of rows as any[]) reviews[r.return_id] = r
    res.json({ ok: true, reviews })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "read failed" })
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const body = (req.body || {}) as {
    return_id?: string
    order_id?: string
    matches?: boolean | null
    condition_ok?: boolean | null
    note?: string | null
    reviewed_by?: string | null
    reviewed_role?: string | null
  }
  const returnId = String(body.return_id ?? "").trim()
  if (!returnId) {
    res.status(400).json({ ok: false, error: "return_id required" })
    return
  }
  const matches = body.matches === true ? true : body.matches === false ? false : null
  const condition = body.condition_ok === true ? true : body.condition_ok === false ? false : null
  const note = body.note != null ? String(body.note).slice(0, 2000) : null
  const by = body.reviewed_by ? String(body.reviewed_by).slice(0, 320) : null
  const role = body.reviewed_role ? String(body.reviewed_role).slice(0, 32) : null
  const orderId = body.order_id ? String(body.order_id) : null

  try {
    const row = await withPg(async (c) => {
      // COALESCE: ainult esitatud väljad muutuvad (NULL jätab vana alles) — v.a. selge false.
      const { rows } = await c.query(
        `INSERT INTO xl_return_review
           (return_id, order_id, matches, condition_ok, note, reviewed_by, reviewed_role, reviewed_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7, now(), now())
         ON CONFLICT (return_id) DO UPDATE SET
           order_id      = COALESCE(EXCLUDED.order_id, xl_return_review.order_id),
           matches       = CASE WHEN $3 IS NULL THEN xl_return_review.matches ELSE $3 END,
           condition_ok  = CASE WHEN $4 IS NULL THEN xl_return_review.condition_ok ELSE $4 END,
           note          = CASE WHEN $5 IS NULL THEN xl_return_review.note ELSE $5 END,
           reviewed_by   = COALESCE(EXCLUDED.reviewed_by, xl_return_review.reviewed_by),
           reviewed_role = COALESCE(EXCLUDED.reviewed_role, xl_return_review.reviewed_role),
           reviewed_at   = now(),
           updated_at    = now()
         RETURNING return_id, order_id, matches, condition_ok, note, reviewed_by, reviewed_role, reviewed_at`,
        [returnId, orderId, matches, condition, note, by, role]
      )
      return rows[0]
    })
    res.json({ ok: true, review: row })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "write failed" })
  }
}
