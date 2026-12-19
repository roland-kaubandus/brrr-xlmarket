/**
 * POST /admin/xl-users/verify — XL Admini DB-kasutaja login-kontroll (B.5).
 *
 * Kutsub: storefront app/api/admin-session/login/route.ts (teenuskonto-proxy kaudu).
 * Sisend: { email, password }. Väljund: { ok, user?: {id,email,role,name} }.
 *
 * Teenuskonto-proxy auth gate'ib juba (service token); see route EI nõua rolli
 * (login-eelne). Vigane parool / mitteaktiivne / tundmatu → { ok:false } (ei lekita, mis).
 * Edu → uuendab last_login_at.
 *
 * HARD RULE #11: parooli ega räsi VÄÄRTUST ei logita.
 */

import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { verifyPassword } from "../../../../lib/password-hash.js"

function makeClient(): Client {
  if (process.env.DATABASE_URL) {
    return new Client({ connectionString: process.env.DATABASE_URL })
  }
  return new Client({
    host: process.env.PGHOST || "localhost",
    port: Number(process.env.PGPORT) || 5435,
    user: process.env.PGUSER || "xlmarket",
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || "xlmarket",
  })
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  const body = (req.body ?? {}) as { email?: unknown; password?: unknown }
  const email = typeof body.email === "string" ? body.email.trim() : ""
  const password = typeof body.password === "string" ? body.password : ""
  if (!email || !password) {
    res.status(400).json({ ok: false, error: "Missing credentials" })
    return
  }

  const c = makeClient()
  await c.connect()
  try {
    const reg = await c.query(`SELECT to_regclass('public.xl_admin_user') IS NOT NULL AS ok`)
    if (!reg.rows[0]?.ok) {
      throw new Error("xl_admin_user tabel puudub — jooksuta scripts/migrations/014-xl-admin-users.sql")
    }
    const r = await c.query(
      `SELECT id, email, password_hash, role, name, active
         FROM xl_admin_user
        WHERE lower(email) = lower($1) AND active = true AND password_hash IS NOT NULL
        LIMIT 1`,
      [email]
    )
    const row = r.rows[0]
    if (!row) {
      res.status(200).json({ ok: false })
      return
    }
    const good = await verifyPassword(password, row.password_hash)
    if (!good) {
      res.status(200).json({ ok: false })
      return
    }
    await c.query(`UPDATE xl_admin_user SET last_login_at = now() WHERE id = $1`, [row.id])
    res.status(200).json({ ok: true, user: { id: row.id, email: row.email, role: row.role, name: row.name } })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "verify failed" })
  } finally {
    await c.end()
  }
}
