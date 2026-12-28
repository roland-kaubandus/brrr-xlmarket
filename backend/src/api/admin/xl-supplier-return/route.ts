/**
 * /admin/xl-supplier-return — Moodul 5 "Tarnijale tagasi": tarnija-poolse tagastuse jälgimine.
 *
 * GET  ?return_ids=a,b,c   (või ?order_id=<id>)
 *   → { ok, rows: { [return_id]: {...} }, return_urls: { [supplier_slug]: url|null } }
 *     return_urls = suppliers.yaml return_url_template (tarnija-agnostiline link konto-tagastusse).
 *
 * POST { return_id, order_id?, supplier_slug, supplier_return_no?, status?, submitted_at?, resolved_at?, note? }
 *   → UPSERT (return_id) kirje. updated_by = actor_detail. Idempotent. → { ok, row }
 *
 * Tarnija-agnostiline (HARD #5): supplier_slug valideeritakse listSuppliers SSoT vastu;
 *   staatus isSupplierReturnStatus vastu. Link ei kõvakodeeri ühtki tarnijat.
 * Auth: teenuskonto (actor_id nõutav). DB-write = normaalne app-write (EI vaja stack-luku, HARD #9).
 * Tabel puudub (migr 031 jooksmata) → GET degradeerub tühjaks (fail-safe, UI jääb kasutatavaks).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { listSuppliers, getSupplierReturnUrl } from "../../../lib/supplier-info.js"
import { isSupplierReturnStatus } from "../../../lib/supplier-return-taxonomy.js"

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

function validSupplierSlugs(): Set<string> {
  return new Set(listSuppliers().map((s) => s.slug))
}

const COLS =
  "id, return_id, order_id, supplier_slug, supplier_return_no, status, submitted_at, resolved_at, note, updated_by, created_at, updated_at"

function parseTs(v: unknown): string | null {
  if (typeof v !== "string" || !v.trim()) return null
  const d = new Date(v.trim())
  return isNaN(d.getTime()) ? null : d.toISOString()
}

export async function GET(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  const actor = (req as any).auth_context?.actor_id
  if (!actor) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const q = (req.query || {}) as Record<string, unknown>
  const returnIds = String(q["return_ids"] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
  const orderId = String(q["order_id"] ?? "").trim()

  // return_urls kõigi aktiivsete tarnijate kohta (UI valib õige return'i supplier_slug järgi).
  const return_urls: Record<string, string | null> = {}
  for (const s of listSuppliers()) return_urls[s.slug] = getSupplierReturnUrl(s.slug)

  const c = makeClient()
  await c.connect()
  try {
    let rows: any[] = []
    if (returnIds.length) {
      const r = await c.query(`SELECT ${COLS} FROM xl_supplier_return WHERE return_id = ANY($1)`, [
        returnIds.slice(0, 500),
      ])
      rows = r.rows
    } else if (orderId) {
      const r = await c.query(`SELECT ${COLS} FROM xl_supplier_return WHERE order_id = $1`, [orderId])
      rows = r.rows
    }
    const out: Record<string, unknown> = {}
    for (const row of rows) out[row.return_id] = row
    res.json({ ok: true, rows: out, return_urls })
  } catch (e) {
    // Tabel puudub → tühi (fail-safe), nagu xl_supplier_order.
    res.json({ ok: true, rows: {}, return_urls, degraded: e instanceof Error ? e.message : "no table" })
  } finally {
    await c.end()
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  const actor = (req as any).auth_context?.actor_id
  if (!actor) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const body = (req.body || {}) as Record<string, unknown>
  const returnId = typeof body.return_id === "string" ? body.return_id.trim() : ""
  const orderId = typeof body.order_id === "string" && body.order_id.trim() ? body.order_id.trim() : null
  const supplierSlug = typeof body.supplier_slug === "string" ? body.supplier_slug.trim() : ""
  const supplierReturnNo =
    typeof body.supplier_return_no === "string" && body.supplier_return_no.trim()
      ? body.supplier_return_no.trim().slice(0, 120)
      : null
  const note = typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 500) : null
  const status = typeof body.status === "string" && body.status.trim() ? body.status.trim() : "esitatud"
  const submittedAt = parseTs(body.submitted_at)
  const resolvedAt = parseTs(body.resolved_at)
  const updatedBy =
    typeof body.updated_by === "string" && body.updated_by.trim()
      ? body.updated_by.trim().slice(0, 200)
      : String(actor)

  if (!returnId) {
    res.status(400).json({ ok: false, error: "return_id required" })
    return
  }
  if (!supplierSlug || !validSupplierSlugs().has(supplierSlug)) {
    res.status(400).json({ ok: false, error: `tundmatu supplier_slug: ${supplierSlug || "(tühi)"}` })
    return
  }
  if (!isSupplierReturnStatus(status)) {
    res.status(400).json({ ok: false, error: `tundmatu staatus: ${status}` })
    return
  }

  const c = makeClient()
  await c.connect()
  try {
    const id = `xlsr_${returnId}`.slice(0, 120)
    const r = await c.query(
      `INSERT INTO xl_supplier_return
         (id, return_id, order_id, supplier_slug, supplier_return_no, status, submitted_at, resolved_at, note, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (return_id) DO UPDATE SET
         order_id = COALESCE(EXCLUDED.order_id, xl_supplier_return.order_id),
         supplier_slug = EXCLUDED.supplier_slug,
         supplier_return_no = COALESCE(EXCLUDED.supplier_return_no, xl_supplier_return.supplier_return_no),
         status = EXCLUDED.status,
         submitted_at = COALESCE(EXCLUDED.submitted_at, xl_supplier_return.submitted_at),
         resolved_at = EXCLUDED.resolved_at,
         note = COALESCE(EXCLUDED.note, xl_supplier_return.note),
         updated_by = EXCLUDED.updated_by,
         -- staatus muutus → nulli alerted_at, et uus "avatud" periood saaks vajadusel uue hoiatuse.
         alerted_at = CASE WHEN xl_supplier_return.status <> EXCLUDED.status THEN NULL ELSE xl_supplier_return.alerted_at END,
         updated_at = now()
       RETURNING ${COLS}`,
      [id, returnId, orderId, supplierSlug, supplierReturnNo, status, submittedAt, resolvedAt, note, updatedBy]
    )
    res.json({ ok: true, row: r.rows[0] })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "insert failed" })
  } finally {
    await c.end()
  }
}
