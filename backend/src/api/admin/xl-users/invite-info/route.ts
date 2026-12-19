/**
 * GET /admin/xl-users/invite-info?token=... — kehtiva tokeni → { email, purpose } (B.5).
 *
 * AVALIK voog (proxy /api/admin-konto/info kutsub ilma sessioonita) — tokenis ise on kaitse.
 * EI tagasta midagi tundlikku peale e-posti+eesmärgi; kehtetu/aegunud → 404.
 * HARD RULE #11: token tuleb query-st, EI logita; võrdlus räsi kaudu.
 */

import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { hashToken } from "../../../../lib/invite-token.js"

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
  const token = typeof req.query.token === "string" ? req.query.token : ""
  if (!token) {
    res.status(400).json({ ok: false, error: "token puudub" })
    return
  }
  const hash = hashToken(token)
  const c = makeClient()
  await c.connect()
  try {
    const r = await c.query(
      `SELECT email, invite_purpose
         FROM xl_admin_user
        WHERE invite_token_hash = $1
          AND invite_expires_at > now()
        LIMIT 1`,
      [hash]
    )
    if (!r.rowCount) {
      // 200 + ok:false (mitte 404) — proxy medusaAdminFetch viskaks non-2xx korral.
      res.status(200).json({ ok: false, error: "Link on kehtetu või aegunud" })
      return
    }
    res.status(200).json({ ok: true, email: r.rows[0].email, purpose: r.rows[0].invite_purpose || "invite" })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "invite-info failed" })
  } finally {
    await c.end()
  }
}
