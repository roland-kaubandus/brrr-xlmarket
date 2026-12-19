/**
 * /admin/xl-action-log — XL Admini tegevuste-logi (B.5, append-only).
 *
 * Kutsub: storefront logAction() SSoT (lib/admin-actions.ts) teenuskonto-proxy kaudu.
 *   GET  → viimased read (filter: entity_type/entity_id, actor_email; limit/offset)
 *   POST → lisa rida { actor_email, actor_role, channel, action, entity_type?, entity_id?, detail?, ip? }
 *
 * Tabel tuleb migratsioonist 015 — route EI loo vaikselt (puudub → SELGE viga).
 * detail jsonb EI tohi sisaldada saladusi (HARD RULE #11) — kutsuja vastutab.
 */

import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"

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
    const reg = await c.query(`SELECT to_regclass('public.xl_admin_action_log') IS NOT NULL AS ok`)
    if (!reg.rows[0]?.ok) {
      throw new Error("xl_admin_action_log tabel puudub — jooksuta scripts/migrations/015-xl-admin-action-log.sql")
    }
    return await fn(c)
  } finally {
    await c.end()
  }
}

export async function GET(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  const q = req.query as Record<string, string | undefined>
  const limit = Math.min(Math.max(Number(q.limit) || 100, 1), 500)
  const offset = Math.max(Number(q.offset) || 0, 0)
  const where: string[] = []
  const vals: unknown[] = []
  let i = 1
  if (q.entity_type) { where.push(`entity_type = $${i++}`); vals.push(q.entity_type) }
  if (q.entity_id) { where.push(`entity_id = $${i++}`); vals.push(q.entity_id) }
  if (q.actor_email) { where.push(`lower(actor_email) = lower($${i++})`); vals.push(q.actor_email) }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : ""
  vals.push(limit, offset)
  try {
    const rows = await withPg((c) =>
      c.query(
        `SELECT id, created_at, actor_email, actor_role, channel, action,
                entity_type, entity_id, detail, ip, undone_at, undone_by
           FROM xl_admin_action_log ${whereSql}
          ORDER BY id DESC LIMIT $${i++} OFFSET $${i}`,
        vals
      ).then((r) => r.rows)
    )
    res.status(200).json({ ok: true, rows })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "list failed" })
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  const b = (req.body ?? {}) as Record<string, unknown>
  const actorEmail = typeof b.actor_email === "string" ? b.actor_email.slice(0, 200) : ""
  const action = typeof b.action === "string" ? b.action.slice(0, 120) : ""
  if (!actorEmail || !action) {
    res.status(400).json({ ok: false, error: "actor_email + action on kohustuslikud" })
    return
  }
  const actorRole = typeof b.actor_role === "string" ? b.actor_role.slice(0, 40) : null
  const channel = typeof b.channel === "string" ? b.channel.slice(0, 40) : "ui"
  const entityType = typeof b.entity_type === "string" ? b.entity_type.slice(0, 60) : null
  const entityId = typeof b.entity_id === "string" ? b.entity_id.slice(0, 120) : null
  const ip = typeof b.ip === "string" ? b.ip.slice(0, 60) : null
  const detail = b.detail && typeof b.detail === "object" ? b.detail : {}
  try {
    const row = await withPg((c) =>
      c.query(
        `INSERT INTO xl_admin_action_log
           (actor_email, actor_role, channel, action, entity_type, entity_id, detail, ip)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         RETURNING id, created_at`,
        [actorEmail, actorRole, channel, action, entityType, entityId, JSON.stringify(detail), ip]
      ).then((r) => r.rows[0])
    )
    res.status(201).json({ ok: true, id: row.id, created_at: row.created_at })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "append failed" })
  }
}
