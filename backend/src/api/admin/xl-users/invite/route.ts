/**
 * POST /admin/xl-users/invite — genereeri (uuesti) ühekordne kutse/taastus-token (B.5).
 *
 * Kutsub: storefront /api/admin/xl-users/invite (admin-gate + logAction + Telegram).
 * Sisend: { id, purpose: 'invite'|'reset', actor_role }. Väljund: { ok, token, expires_at, purpose, email }.
 *
 * ROLLI-VÄRAV: actor_role='admin' (kaitse-sügavus; proxy gate'ib esmalt).
 * HARD RULE #11: DB-sse ainult räsi; token tagastatakse ÜHE korra (link), EI logita.
 */

import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { generateInviteToken, inviteTtlMs, type InvitePurpose } from "../../../../lib/invite-token.js"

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
  const b = (req.body ?? {}) as { id?: unknown; purpose?: unknown; actor_role?: unknown }
  if (b.actor_role !== "admin") {
    res.status(403).json({ ok: false, error: "Ainult admin-roll saab kutseid genereerida" })
    return
  }
  const id = typeof b.id === "string" ? b.id : ""
  const purpose: InvitePurpose = b.purpose === "invite" ? "invite" : "reset"
  if (!id) {
    res.status(400).json({ ok: false, error: "id puudub" })
    return
  }

  const { token, hash } = generateInviteToken()
  const expiresAt = new Date(Date.now() + inviteTtlMs(purpose))

  const c = makeClient()
  await c.connect()
  try {
    const r = await c.query(
      `UPDATE xl_admin_user
          SET invite_token_hash = $1, invite_expires_at = $2, invite_purpose = $3, invite_created_at = now()
        WHERE id = $4
        RETURNING email`,
      [hash, expiresAt, purpose, id]
    )
    if (!r.rowCount) {
      // 200 + ok:false — proxy medusaAdminFetch viskaks non-2xx korral.
      res.status(200).json({ ok: false, error: "Kasutajat ei leitud" })
      return
    }
    res.status(200).json({ ok: true, token, expires_at: expiresAt, purpose, email: r.rows[0].email })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "invite failed" })
  } finally {
    await c.end()
  }
}
