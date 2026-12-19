/**
 * /admin/xl-users — XL Admini kasutajate+rollide haldus (B.5).
 *
 * Kutsub: storefront app/api/admin/xl-users/route.ts (teenuskonto-proxy + cookie-gate).
 *   GET   → kasutajate loend (ilma password_hash'ita)
 *   POST  → loo kasutaja { email, password, role, name }
 *   PATCH → muuda { id, role?, active?, name?, password? }
 *
 * ROLLI-VÄRAV (kaitse-sügavus): MUTATSIOON (POST/PATCH) nõuab actor_role='admin'
 *   body's (storefront proxy edastab verifitseeritud sessiooni rolli). Proxy gate'ib
 *   esmalt; see on teine kiht. GET lubab iga sisselogitud admini (loend pole tundlik).
 *
 * KÕIK mutatsioonid logitakse xl_admin_action_log'i (kutsuja logAction SSoT teeb seda
 * storefront-poolel — siin ei duubelda; see route = ainult DB-kirjutus).
 *
 * HARD RULE #11: password_hash EI OLE kunagi vastuses ega logis.
 */

import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { randomBytes } from "crypto"
import { hashPassword } from "../../../lib/password-hash.js"
import { generateInviteToken, inviteTtlMs } from "../../../lib/invite-token.js"

const ROLES = new Set(["admin", "ladu", "müük"])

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

async function withPg<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = makeClient()
  await c.connect()
  try {
    const reg = await c.query(`SELECT to_regclass('public.xl_admin_user') IS NOT NULL AS ok`)
    if (!reg.rows[0]?.ok) {
      throw new Error("xl_admin_user tabel puudub — jooksuta scripts/migrations/014-xl-admin-users.sql")
    }
    return await fn(c)
  } finally {
    await c.end()
  }
}

/** Mutatsiooni rolli-värav: body.actor_role peab olema 'admin'. */
function requireAdminRole(req: MedusaRequest, res: MedusaResponse): boolean {
  const role = (req.body as any)?.actor_role
  if (role !== "admin") {
    res.status(403).json({ ok: false, error: "Ainult admin-roll saab kasutajaid hallata" })
    return false
  }
  return true
}

export async function GET(_req: MedusaRequest, res: MedusaResponse): Promise<void> {
  try {
    const users = await withPg((c) =>
      c.query(
        `SELECT id, email, role, name, active, created_at, updated_at, created_by, last_login_at,
                (password_hash IS NULL) AS pending,
                (invite_token_hash IS NOT NULL AND invite_expires_at > now()) AS invite_active
           FROM xl_admin_user ORDER BY active DESC, lower(email)`
      ).then((r) => r.rows)
    )
    res.status(200).json({ ok: true, users })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "list failed" })
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!requireAdminRole(req, res)) return
  const b = (req.body ?? {}) as { email?: unknown; password?: unknown; role?: unknown; name?: unknown; actor_detail?: unknown }
  const email = typeof b.email === "string" ? b.email.trim() : ""
  const password = typeof b.password === "string" ? b.password : ""
  const role = typeof b.role === "string" ? b.role : ""
  const name = typeof b.name === "string" ? b.name.trim().slice(0, 120) : null
  const createdBy = typeof b.actor_detail === "string" ? b.actor_detail.slice(0, 200) : null

  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    res.status(400).json({ ok: false, error: "Vigane e-post" })
    return
  }
  if (!ROLES.has(role)) {
    res.status(400).json({ ok: false, error: "Vigane roll (admin | ladu | müük)" })
    return
  }
  // KUTSE-TEE (vaikimisi, HARD RULE #8): parool puudub → kirje ilma paroolita + ühekordne
  //   kutse-token; INIMENE seab ise parooli lingilt. Parool antud (legacy/override) → räsistab.
  const useInvite = !password
  if (password && password.length < 8) {
    res.status(400).json({ ok: false, error: "Parool peab olema vähemalt 8 märki" })
    return
  }

  try {
    const id = "xau_" + randomBytes(12).toString("hex")
    const hash = password ? await hashPassword(password) : null
    const invite = useInvite ? generateInviteToken() : null
    const expiresAt = useInvite ? new Date(Date.now() + inviteTtlMs("invite")) : null

    const out = await withPg(async (c) => {
      const dup = await c.query(`SELECT 1 FROM xl_admin_user WHERE lower(email) = lower($1)`, [email])
      if (dup.rowCount) {
        const err: any = new Error("See e-post on juba olemas")
        err.code = "DUP"
        throw err
      }
      const r = await c.query(
        `INSERT INTO xl_admin_user
           (id, email, password_hash, role, name, created_by,
            invite_token_hash, invite_expires_at, invite_purpose, invite_created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, CASE WHEN $7 IS NULL THEN NULL ELSE now() END)
         RETURNING id, email, role, name, active, created_at`,
        [id, email, hash, role, name, createdBy, invite?.hash ?? null, expiresAt, useInvite ? "invite" : null]
      )
      return r.rows[0]
    })

    // HARD RULE #11: token (invite.token) EI logita; läheb AINULT vastuses (admin ehitab lingi).
    res.status(201).json({
      ok: true,
      user: out,
      invite: invite ? { token: invite.token, expires_at: expiresAt, purpose: "invite" } : null,
    })
  } catch (e: any) {
    const status = e?.code === "DUP" ? 409 : 500
    res.status(status).json({ ok: false, error: e instanceof Error ? e.message : "create failed" })
  }
}

export async function PATCH(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!requireAdminRole(req, res)) return
  const b = (req.body ?? {}) as { id?: unknown; role?: unknown; active?: unknown; name?: unknown; password?: unknown }
  const id = typeof b.id === "string" ? b.id : ""
  if (!id) {
    res.status(400).json({ ok: false, error: "id puudub" })
    return
  }
  if (b.role !== undefined && !ROLES.has(String(b.role))) {
    res.status(400).json({ ok: false, error: "Vigane roll" })
    return
  }
  if (b.password !== undefined && (typeof b.password !== "string" || b.password.length < 8)) {
    res.status(400).json({ ok: false, error: "Parool peab olema vähemalt 8 märki" })
    return
  }

  try {
    const sets: string[] = []
    const vals: unknown[] = []
    let i = 1
    if (b.role !== undefined) { sets.push(`role = $${i++}`); vals.push(String(b.role)) }
    if (b.active !== undefined) { sets.push(`active = $${i++}`); vals.push(Boolean(b.active)) }
    if (b.name !== undefined) { sets.push(`name = $${i++}`); vals.push(String(b.name).trim().slice(0, 120) || null) }
    if (b.password !== undefined) { sets.push(`password_hash = $${i++}`); vals.push(await hashPassword(String(b.password))) }
    if (sets.length === 0) {
      res.status(400).json({ ok: false, error: "Midagi muuta ei antud" })
      return
    }
    sets.push(`updated_at = now()`)
    vals.push(id)
    const row = await withPg((c) =>
      c.query(
        `UPDATE xl_admin_user SET ${sets.join(", ")} WHERE id = $${i}
         RETURNING id, email, role, name, active, updated_at`,
        vals
      ).then((r) => r.rows[0])
    )
    if (!row) {
      res.status(404).json({ ok: false, error: "Kasutajat ei leitud" })
      return
    }
    res.status(200).json({ ok: true, user: row })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "update failed" })
  }
}
