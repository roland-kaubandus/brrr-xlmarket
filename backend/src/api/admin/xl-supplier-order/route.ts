/**
 * /admin/xl-supplier-order — Moodul 1 "Telli tarnijalt": tarnija-tellimuse OLEK + MÄRGI TELLITUKS.
 *
 * GET  ?order_ids[]=...            → { ok, rows: { [`${order_id}:${supplier_slug}`]: {...} } }
 *   Tagastab olemasolevad (order, supplier) märked → järjekord teab, mis on juba tellitud.
 *
 * POST { order_id, supplier_slug, supplier_order_no?, note? }
 *   → UPSERT (order_id, supplier_slug) märge. ordered_by = actor_detail. Idempotent
 *     (uuesti märkimine uuendab supplier_order_no + updated_at). → { ok, row }
 *
 * Tarnija-agnostiline (HARD #5): supplier_slug valideeritakse listSuppliers SSoT vastu.
 * Auth: teenuskonto (actor_id nõutav). DB-write runtime (EI vaja stack-luku — see on
 * normaalne app-write nagu tellimus ise, mitte pipeline/skript, HARD #9).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { listSuppliers } from "../../../lib/supplier-info.js"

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

export async function GET(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  const actor = (req as any).auth_context?.actor_id
  if (!actor) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const q = (req.query || {}) as Record<string, unknown>
  const raw = q["order_ids"] ?? q["order_ids[]"]
  const orderIds = Array.isArray(raw)
    ? raw.map((v) => String(v)).filter(Boolean)
    : typeof raw === "string" && raw.trim()
      ? [raw.trim()]
      : []

  const c = makeClient()
  await c.connect()
  try {
    let rows: any[] = []
    if (orderIds.length) {
      const r = await c.query(
        `SELECT id, order_id, supplier_slug, supplier_order_no, ordered_at, ordered_by, note
         FROM xl_supplier_order WHERE order_id = ANY($1)`,
        [orderIds.slice(0, 500)]
      )
      rows = r.rows
    }
    const out: Record<string, unknown> = {}
    for (const row of rows) {
      out[`${row.order_id}:${row.supplier_slug}`] = {
        id: row.id,
        order_id: row.order_id,
        supplier_slug: row.supplier_slug,
        supplier_order_no: row.supplier_order_no,
        ordered_at: row.ordered_at,
        ordered_by: row.ordered_by,
        note: row.note,
      }
    }
    res.json({ ok: true, rows: out })
  } catch (e) {
    // Tabel puudub (migration 025 jooksmata) → tühi olek (fail-safe, UI jääb kasutatavaks).
    res.json({ ok: true, rows: {}, degraded: e instanceof Error ? e.message : "no table" })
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
  const body = (req.body || {}) as {
    order_id?: unknown
    supplier_slug?: unknown
    supplier_order_no?: unknown
    note?: unknown
    ordered_by?: unknown
  }
  const orderId = typeof body.order_id === "string" ? body.order_id.trim() : ""
  const supplierSlug = typeof body.supplier_slug === "string" ? body.supplier_slug.trim() : ""
  const supplierOrderNo =
    typeof body.supplier_order_no === "string" && body.supplier_order_no.trim()
      ? body.supplier_order_no.trim().slice(0, 120)
      : null
  const note = typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 500) : null
  // ordered_by: storefront edastab actor_detail (claude-code-test VÕI admin-email); fallback actor.
  const orderedBy =
    typeof body.ordered_by === "string" && body.ordered_by.trim()
      ? body.ordered_by.trim().slice(0, 200)
      : String(actor)

  if (!orderId) {
    res.status(400).json({ ok: false, error: "order_id required" })
    return
  }
  if (!supplierSlug || !validSupplierSlugs().has(supplierSlug)) {
    res.status(400).json({ ok: false, error: `tundmatu supplier_slug: ${supplierSlug || "(tühi)"}` })
    return
  }

  const c = makeClient()
  await c.connect()
  try {
    const id = `xlso_${orderId}_${supplierSlug}`.slice(0, 120)
    const r = await c.query(
      `INSERT INTO xl_supplier_order (id, order_id, supplier_slug, supplier_order_no, ordered_by, note)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (order_id, supplier_slug) DO UPDATE SET
         supplier_order_no = COALESCE(EXCLUDED.supplier_order_no, xl_supplier_order.supplier_order_no),
         ordered_by = EXCLUDED.ordered_by,
         note = COALESCE(EXCLUDED.note, xl_supplier_order.note),
         updated_at = now()
       RETURNING id, order_id, supplier_slug, supplier_order_no, ordered_at, ordered_by, note`,
      [id, orderId, supplierSlug, supplierOrderNo, orderedBy, note]
    )
    res.json({ ok: true, row: r.rows[0] })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "insert failed" })
  } finally {
    await c.end()
  }
}
