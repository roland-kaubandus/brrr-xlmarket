/**
 * /admin/xl-stock — Oma-lao seis + käsitsi-liikumised (Järk 2a, XL Admin ladu).
 *
 * GET  → { ok, location:{id,label}, rows:[{variant_id, sku, title, title_et, handle, thumbnail,
 *          qty_on_hand, avg_cost_net_cents, value_net_cents, updated_at}], totals:{skus, units, value_net_cents} }
 *        Ainult variandid, millel on xl_stock_cost rida (oma laoseis). qty_on_hand>0 vaikimisi,
 *        ?all=1 → ka 0-seis (nt müüdud tühjaks, ajalugu). Väärtus = qty × avg (kaalutud keskmine).
 *
 * POST { variant_id, sku?, delta, reason, unit_cost_net_cents?, note?, ref? }
 *        → üks liikumine (receive/import/adjust/return/cancel/sale) + recompute (kaalutud keskmine).
 *        delta>0 + reason receive/import + unit_cost_net_cents → tõstab kaalutud keskmist.
 *        Negatiivse lõpp-qty korral → 400 (ei luba miinust). Transaktsioonis (BEGIN/COMMIT).
 *
 * Lokatsioon = activeWarehouseLocationId() (site-profiil, HARD #14) — EI "count==1".
 * Auth: teenuskonto (actor_id). Kirjutamine logitakse storefront-proxy's (logAction).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { insertMovement, type StockReason } from "../../../lib/stock-ledger.js"
import { activeWarehouseLocationId } from "../../../lib/site-profile.js"

const REASONS: StockReason[] = ["receive", "import", "adjust", "return", "cancel", "sale"]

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
  const locationId = activeWarehouseLocationId()
  const all = String(req.query?.all ?? "") === "1"
  try {
    const rows = await withPg(async (c) => {
      const { rows } = await c.query(
        `SELECT sc.variant_id, sc.sku, sc.qty_on_hand, sc.avg_cost_net_cents, sc.updated_at,
                pv.title AS variant_title, p.id AS product_id, p.title, p.handle, p.thumbnail, p.metadata
           FROM xl_stock_cost sc
           LEFT JOIN product_variant pv ON pv.id = sc.variant_id
           LEFT JOIN product p ON p.id = pv.product_id
          WHERE sc.location_id = $1 ${all ? "" : "AND sc.qty_on_hand > 0"}
          ORDER BY sc.updated_at DESC`,
        [locationId]
      )
      return rows as any[]
    })
    const mapped = rows.map((r) => {
      const metadata = (r.metadata || {}) as Record<string, any>
      const qty = Number(r.qty_on_hand)
      const avg = Number(r.avg_cost_net_cents)
      return {
        variant_id: r.variant_id,
        sku: r.sku,
        product_id: r.product_id,
        title: r.title,
        title_et: (metadata.title_et as string) || null,
        variant_title: r.variant_title,
        handle: r.handle,
        thumbnail: r.thumbnail,
        qty_on_hand: qty,
        avg_cost_net_cents: avg,
        value_net_cents: qty * avg,
        updated_at: r.updated_at,
      }
    })
    const totals = {
      skus: mapped.length,
      units: mapped.reduce((s, r) => s + r.qty_on_hand, 0),
      value_net_cents: mapped.reduce((s, r) => s + r.value_net_cents, 0),
    }
    res.json({
      ok: true,
      location: { id: locationId, label: "" },
      rows: mapped,
      totals,
    })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "stock list failed" })
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  const actorId = (req as any).auth_context?.actor_id
  if (!actorId) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const body = (req.body ?? {}) as Record<string, any>
  const variantId = String(body.variant_id ?? "").trim()
  const sku = body.sku != null ? String(body.sku).trim() || null : null
  const delta = Number(body.delta)
  const reason = String(body.reason ?? "").trim() as StockReason
  const actor = body.actor != null ? String(body.actor).trim() || null : null
  const note = body.note != null ? String(body.note).trim() || null : null
  const ref = body.ref != null ? String(body.ref).trim() || null : null
  const unitCost =
    body.unit_cost_net_cents != null && body.unit_cost_net_cents !== ""
      ? Math.round(Number(body.unit_cost_net_cents))
      : null

  if (!variantId) {
    res.status(400).json({ ok: false, error: "variant_id kohustuslik" })
    return
  }
  if (!Number.isInteger(delta) || delta === 0) {
    res.status(400).json({ ok: false, error: "delta peab olema nullist erinev täisarv" })
    return
  }
  if (!REASONS.includes(reason)) {
    res.status(400).json({ ok: false, error: `reason peab olema üks: ${REASONS.join(", ")}` })
    return
  }
  if (unitCost != null && (!Number.isFinite(unitCost) || unitCost < 0)) {
    res.status(400).json({ ok: false, error: "unit_cost_net_cents peab olema >= 0" })
    return
  }
  const locationId = activeWarehouseLocationId()
  if (!locationId) {
    res.status(503).json({ ok: false, error: "Site-profiilil puudub lao-lokatsioon" })
    return
  }

  try {
    const result = await withPg(async (c) => {
      await c.query("BEGIN")
      try {
        const out = await insertMovement(c, {
          variantId,
          sku,
          locationId,
          delta,
          reason,
          ref,
          unitCostNetCents: delta > 0 ? unitCost : null,
          actor,
          note,
        })
        await c.query("COMMIT")
        return out
      } catch (e) {
        await c.query("ROLLBACK")
        throw e
      }
    })
    res.json({ ok: true, movement_id: result.id, state: result.state })
  } catch (e) {
    const msg = e instanceof Error ? e.message : "movement failed"
    const status = msg.includes("negatiivne") ? 400 : 500
    res.status(status).json({ ok: false, error: msg })
  }
}
