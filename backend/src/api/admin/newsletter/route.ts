/**
 * /admin/newsletter — uudiskirja-nõusolekute VAADE + CSV-eksport (ainult admin, GDPR).
 *
 * GET /admin/newsletter
 *   ?q=<email-fragment>           → ILIKE filter e-postile
 *   ?status=confirmed|pending|unsubscribed|all   (vaikimisi all)
 *   ?source=footer|header|checkout|account|all   (vaikimisi all)
 *   ?limit=<1..500>  ?offset=<n>  → leheküljestus (UI)
 *   ?export=1                     → KÕIK vastavad read (cap 100000), leheküljestust eiratakse (CSV allikas)
 *   → JSON { stats, total, rows }
 *
 * `stats` loetakse SSoT-SQL-ist scripts/sql/newsletter-stats.sql (sama, mida loeb weekly-qa [4b];
 * HARD RULE #5 — üks allikas, kaks tarbijat). Fail puudub image's → stats=null (list töötab edasi,
 * tile'id näitavad "—"), WARN logi; EI dubleeri päringut (väldib triivi).
 *
 * READ-ONLY: ükski haru EI kirjuta DB-d (ei stack-lukku vaja, HARD RULE #9). PII (e-post) →
 * route on Medusa admin-kaitse all (auth_context.actor_id) + storefront-proxy readAdminSession.
 */

import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { readFileSync } from "node:fs"
import { join } from "node:path"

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
  try { return await fn(c) } finally { await c.end() }
}

function requireAdmin(req: MedusaRequest, res: MedusaResponse): string | null {
  const actor = (req as any).auth_context?.actor_id
  if (!actor) {
    res.status(401).json({ message: "Authentication required" })
    return null
  }
  return String(actor)
}

// SSoT koondstatistika-SQL (backend/scripts/sql/newsletter-stats.sql — backend build-kontekstis,
// et Dockerfile COPY --from=builder /app/scripts/sql/... leiaks selle). Image's: cwd=/app → scripts/sql/...
// Host-dev: process.cwd()=backend → scripts/sql/... ; proovime mõlemad, FAIL → null (list jääb alles).
function readStatsSql(): string | null {
  const candidates = [
    join(process.cwd(), "scripts/sql/newsletter-stats.sql"),
    join(process.cwd(), "../scripts/sql/newsletter-stats.sql"),
  ]
  for (const p of candidates) {
    try { return readFileSync(p, "utf8") } catch { /* proovi järgmist */ }
  }
  console.warn("[admin/newsletter] newsletter-stats.sql puudub image's — stats=null (lisa COPY-rida Dockerfile'i)")
  return null
}

const STATUSES = new Set(["confirmed", "pending", "unsubscribed"])
const SOURCES = new Set(["footer", "header", "checkout", "account", "purchase", "cart"])

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  if (!requireAdmin(req, res)) return

  const qp = (req.query as any) || {}
  const q = String(qp.q || "").trim().toLowerCase()
  const statusRaw = String(qp.status || "all").trim()
  const sourceRaw = String(qp.source || "all").trim()
  const isExport = String(qp.export || "") === "1"
  const limit = isExport ? 100000 : Math.min(500, Math.max(1, Number(qp.limit) || 100))
  const offset = isExport ? 0 : Math.max(0, Number(qp.offset) || 0)

  const where: string[] = []
  const args: any[] = []
  if (q) { args.push(`%${q}%`); where.push(`lower(email) LIKE $${args.length}`) }
  if (STATUSES.has(statusRaw)) { args.push(statusRaw); where.push(`status = $${args.length}`) }
  if (SOURCES.has(sourceRaw)) { args.push(sourceRaw); where.push(`source = $${args.length}`) }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : ""

  try {
    const data = await withPg(async (c) => {
      const ex = await c.query(`SELECT to_regclass('public.newsletter_consent') IS NOT NULL AS ok`)
      if (!ex.rows[0]?.ok) {
        return { table_exists: false, stats: null, total: 0, rows: [] }
      }

      // stats (SSoT SQL) — eraldi, ei sõltu filtrist
      let stats: any = null
      const sql = readStatsSql()
      if (sql) {
        try { stats = (await c.query(sql)).rows[0]?.stats ?? null }
        // SILENT-OK: admin-dashboardi statistika-päring kukkus → stats=null (UI näitab "—"),
        // nimekiri+total laetakse eraldi → read-path degradatsioon, EI ole andmekadu.
        catch (e: any) { console.warn("[admin/newsletter] stats-päring kukkus:", e.message) }
      }

      const totalRow = await c.query(`SELECT count(*)::int AS n FROM newsletter_consent ${whereSql}`, args)
      const total = totalRow.rows[0]?.n ?? 0

      const listArgs = [...args, limit, offset]
      const rows = (await c.query(
        `SELECT id, email, locale, source, status,
                created_at, confirmed_at, unsubscribed_at, consent_text_version
           FROM newsletter_consent
           ${whereSql}
          ORDER BY created_at DESC
          LIMIT $${listArgs.length - 1} OFFSET $${listArgs.length}`,
        listArgs
      )).rows

      return { table_exists: true, stats, total, rows }
    })
    return res.json(data)
  } catch (err: any) {
    res.status(500).json({ message: err.message })
  }
}
