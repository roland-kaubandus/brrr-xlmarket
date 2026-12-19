/**
 * POST /admin/xl-users/set-password — token + uus parool → sea hash, kustuta token, active=true (B.5).
 *
 * AVALIK voog (proxy /api/admin-konto/set-password kutsub ilma sessioonita) — tokenis ise on kaitse.
 * Kehtib nii kutse (invite) kui taastuse (reset) jaoks: sama lõppsamm.
 * HARD RULE #11: token+parool tulevad kehast, EI logita.
 */

import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { hashToken } from "../../../../lib/invite-token.js"
import { hashPassword } from "../../../../lib/password-hash.js"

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
  const b = (req.body ?? {}) as { token?: unknown; password?: unknown }
  const token = typeof b.token === "string" ? b.token : ""
  const password = typeof b.password === "string" ? b.password : ""
  if (!token) {
    res.status(400).json({ ok: false, error: "token puudub" })
    return
  }
  if (password.length < 8) {
    // 200 + ok:false — proxy medusaAdminFetch viskaks non-2xx korral.
    res.status(200).json({ ok: false, error: "Parool peab olema vähemalt 8 tähemärki" })
    return
  }

  const hash = hashToken(token)
  const c = makeClient()
  await c.connect()
  try {
    // Leia kehtiv token
    const found = await c.query(
      `SELECT id, email, invite_purpose
         FROM xl_admin_user
        WHERE invite_token_hash = $1
          AND invite_expires_at > now()
        LIMIT 1`,
      [hash]
    )
    if (!found.rowCount) {
      // 200 + ok:false — proxy medusaAdminFetch viskaks non-2xx korral.
      res.status(200).json({ ok: false, error: "Link on kehtetu või aegunud" })
      return
    }
    const row = found.rows[0]
    const pwHash = await hashPassword(password)
    await c.query(
      `UPDATE xl_admin_user
          SET password_hash = $1,
              active = true,
              invite_token_hash = NULL,
              invite_expires_at = NULL,
              invite_purpose = NULL,
              invite_created_at = NULL,
              updated_at = now()
        WHERE id = $2`,
      [pwHash, row.id]
    )
    res.status(200).json({ ok: true, email: row.email, purpose: row.invite_purpose || "invite" })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "set-password failed" })
  } finally {
    await c.end()
  }
}
