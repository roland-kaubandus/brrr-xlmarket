/**
 * /admin/xl-outlet-listing/bulk-price — Outlet massihind (Tarmo 2026-12-29).
 *
 * Vali mitu Outlet-kuulutust → määra KÕIGILE fikseeritud hind VÕI −X% praegusest.
 *
 * POST { outlet_product_ids[] | batch_id, mode:"fixed"|"discount_pct", value, created_by? }
 *   mode="fixed":        value = uus hind sentides (sama kõigile), > 0
 *   mode="discount_pct": value = allahindlus-% (0..95), rakendub iga kuulutuse PRAEGUSELE hinnale
 *   → uuendab xl_outlet_listing.listing_price_cents + variandi eur-hinna (price.amount)
 *
 * Ainult müümata + tühistamata kuulutused (sold_at IS NULL AND undone_at IS NULL).
 * HARD #5: hind SSoT = outlet-pricing.ts; siin ainult mass-rakendus. Vaba hind → EI blokeeri
 *   alla-kulu (storefront näitab kollast hoiatust); value>0 ainus kõva piirang.
 * HARD #6 UNDO: iga muudetud kuulutuse VANA+UUS hind logitakse xl_outlet_bulk_price_log'i ühe
 *   bulk_op_id alla → vastus tagastab bulk_op_id → "Võta massihind tagasi" taastab (undo-route).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { randomUUID } from "crypto"
import { shopCurrency } from "../../../../lib/site-profile.js"

/** BULKOP-<ts36>-<rand6> — rühmitab ühe massitöö undo jaoks. */
function makeBulkOpId(): string {
  return `BULKOP-${Date.now().toString(36)}-${randomUUID().replace(/-/g, "").slice(0, 6)}`
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const body = (req.body || {}) as Record<string, any>
  const knex = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION)

  const ids: string[] = Array.isArray(body.outlet_product_ids)
    ? body.outlet_product_ids.map((s: any) => String(s).trim()).filter(Boolean)
    : []
  const batchId = String(body.batch_id || "").trim()
  const mode = String(body.mode || "").trim()
  const value = Number(body.value)

  if (!ids.length && !batchId) {
    res.status(400).json({ ok: false, error: "outlet_product_ids või batch_id nõutav" })
    return
  }
  if (mode !== "fixed" && mode !== "discount_pct") {
    res.status(400).json({ ok: false, error: "mode peab olema 'fixed' või 'discount_pct'" })
    return
  }
  if (!Number.isFinite(value)) {
    res.status(400).json({ ok: false, error: "value peab olema arv" })
    return
  }
  if (mode === "fixed" && value <= 0) {
    res.status(400).json({ ok: false, error: "fikseeritud hind peab olema > 0 senti" })
    return
  }
  if (mode === "discount_pct" && (value <= 0 || value >= 95)) {
    res.status(400).json({ ok: false, error: "allahindlus-% peab olema 0 < x < 95" })
    return
  }

  try {
    // sihtkuulutused (ainult müümata + tühistamata)
    let qb = knex("xl_outlet_listing")
      .whereNull("sold_at")
      .whereNull("undone_at")
      .select("outlet_product_id", "sku", "listing_price_cents")
    if (ids.length) qb = qb.whereIn("outlet_product_id", ids)
    else qb = qb.where({ batch_id: batchId })
    const listings = await qb
    if (!listings.length) {
      res.status(404).json({ ok: false, error: "Ühtegi müümata Outlet-kuulutust ei leitud" })
      return
    }

    const createdBy = String(body.created_by || "").trim() || null
    const bulkOpId = makeBulkOpId()
    const updated: Array<{ outlet_product_id: string; sku: string; old: number; neu: number }> = []
    for (const l of listings) {
      const old = Number(l.listing_price_cents) || 0
      let neu: number
      if (mode === "fixed") neu = Math.round(value)
      else neu = Math.max(1, Math.round(old * (1 - value / 100)))
      if (neu === old) continue

      // variandi eur-hind (price.amount) — sama tee mis pipeline-reprice
      const priceRow = await knex("product_variant as pv")
        .join("product_variant_price_set as pvps", "pvps.variant_id", "pv.id")
        .join("price as pr", function (this: any) {
          this.on("pr.price_set_id", "pvps.price_set_id").andOn(
            knex.raw("pr.currency_code = ?", [shopCurrency()])
          )
        })
        .where("pv.sku", l.sku)
        .whereNull("pv.deleted_at")
        .first("pr.id as price_id")
      if (priceRow?.price_id) {
        await knex("price").where({ id: priceRow.price_id }).update({ amount: neu, updated_at: knex.fn.now() })
      }
      await knex("xl_outlet_listing")
        .where({ outlet_product_id: l.outlet_product_id })
        .update({ listing_price_cents: neu, updated_at: knex.fn.now() })
      // HARD #6 UNDO-logi: vana→uus ühe bulk_op_id alla
      await knex("xl_outlet_bulk_price_log").insert({
        id: randomUUID(),
        bulk_op_id: bulkOpId,
        outlet_product_id: l.outlet_product_id,
        sku: l.sku,
        old_price_cents: old,
        new_price_cents: neu,
        mode,
        value,
        created_by: createdBy,
      })
      updated.push({ outlet_product_id: l.outlet_product_id, sku: l.sku, old, neu })
    }

    res.json({ ok: true, bulk_op_id: updated.length ? bulkOpId : null, mode, value, matched: listings.length, updated: updated.length, items: updated })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "bulk-price failed" })
  }
}

/**
 * GET — viimased massitööd (UI "Võta massihind tagasi" nimekiri).
 * ?limit=<n> (vaikimisi 10). Tagastab op-kaupa: mitu rida, mitu veel aktiivset (tagasivõetav).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const knex = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION)
  const limit = Math.min(50, Math.max(1, Number((req.query as any)?.limit) || 10))
  try {
    const ops = await knex("xl_outlet_bulk_price_log")
      .select("bulk_op_id", "mode", "value", "created_by")
      .count({ rows: "*" })
      .sum({ active: knex.raw("CASE WHEN undone_at IS NULL THEN 1 ELSE 0 END") })
      .max({ created_at: "created_at" })
      .groupBy("bulk_op_id", "mode", "value", "created_by")
      .orderByRaw("max(created_at) DESC")
      .limit(limit)
    res.json({
      ok: true,
      ops: ops.map((o: any) => ({
        bulk_op_id: o.bulk_op_id,
        mode: o.mode,
        value: Number(o.value),
        created_by: o.created_by,
        created_at: o.created_at,
        rows: Number(o.rows),
        active: Number(o.active),
      })),
    })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "bulk-price GET failed" })
  }
}
