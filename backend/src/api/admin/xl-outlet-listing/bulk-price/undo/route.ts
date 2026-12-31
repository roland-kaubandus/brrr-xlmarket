/**
 * /admin/xl-outlet-listing/bulk-price/undo — Võta massihind tagasi (Tarmo 2026-12-30, HARD #6 UNDO).
 *
 * POST { bulk_op_id, undone_by? }
 *   → laeb xl_outlet_bulk_price_log read, kus bulk_op_id JA undone_at IS NULL
 *   → iga rea puhul OHUTU taaste: AINULT kui kuulutus ikka müümata+tühistamata JA
 *     praegune listing_price_cents == new_price_cents (keegi ei muutnud vahepeal)
 *     → taastab old_price_cents xl_outlet_listing'i + variandi eur-hinda
 *   → märgib logi-rea undone_at. Müüdud/muudetud read jäetakse vahele (raporteeritakse).
 *
 * Vastus: { ok, bulk_op_id, reverted, skipped, items }
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { shopCurrency } from "../../../../../lib/site-profile.js"

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const body = (req.body || {}) as Record<string, any>
  const knex = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION)

  const bulkOpId = String(body.bulk_op_id || "").trim()
  const undoneBy = String(body.undone_by || "").trim() || null
  if (!bulkOpId) {
    res.status(400).json({ ok: false, error: "bulk_op_id nõutav" })
    return
  }

  try {
    const logRows = await knex("xl_outlet_bulk_price_log")
      .where({ bulk_op_id: bulkOpId })
      .whereNull("undone_at")
      .select("id", "outlet_product_id", "sku", "old_price_cents", "new_price_cents")
    if (!logRows.length) {
      res.status(404).json({ ok: false, error: "Massitööd ei leitud või juba tagasi võetud" })
      return
    }

    const reverted: Array<{ outlet_product_id: string; sku: string; from: number; to: number }> = []
    const skipped: Array<{ outlet_product_id: string; sku: string; reason: string }> = []

    for (const r of logRows) {
      const old = Number(r.old_price_cents) || 0
      const neu = Number(r.new_price_cents) || 0

      const listing = await knex("xl_outlet_listing")
        .where({ outlet_product_id: r.outlet_product_id })
        .first("listing_price_cents", "sold_at", "undone_at")
      if (!listing) {
        skipped.push({ outlet_product_id: r.outlet_product_id, sku: r.sku, reason: "kuulutus puudub" })
        continue
      }
      if (listing.sold_at) {
        skipped.push({ outlet_product_id: r.outlet_product_id, sku: r.sku, reason: "müüdud" })
        continue
      }
      if (listing.undone_at) {
        skipped.push({ outlet_product_id: r.outlet_product_id, sku: r.sku, reason: "kuulutus tühistatud" })
        continue
      }
      if (Number(listing.listing_price_cents) !== neu) {
        skipped.push({ outlet_product_id: r.outlet_product_id, sku: r.sku, reason: "hind muudetud vahepeal" })
        continue
      }

      // taasta variandi eur-hind
      const priceRow = await knex("product_variant as pv")
        .join("product_variant_price_set as pvps", "pvps.variant_id", "pv.id")
        .join("price as pr", function (this: any) {
          this.on("pr.price_set_id", "pvps.price_set_id").andOn(
            knex.raw("pr.currency_code = ?", [shopCurrency()])
          )
        })
        .where("pv.sku", r.sku)
        .whereNull("pv.deleted_at")
        .first("pr.id as price_id")
      if (priceRow?.price_id) {
        await knex("price").where({ id: priceRow.price_id }).update({ amount: old, updated_at: knex.fn.now() })
      }
      await knex("xl_outlet_listing")
        .where({ outlet_product_id: r.outlet_product_id })
        .update({ listing_price_cents: old, updated_at: knex.fn.now() })
      await knex("xl_outlet_bulk_price_log")
        .where({ id: r.id })
        .update({ undone_at: knex.fn.now(), undone_by: undoneBy })
      reverted.push({ outlet_product_id: r.outlet_product_id, sku: r.sku, from: neu, to: old })
    }

    res.json({ ok: true, bulk_op_id: bulkOpId, reverted: reverted.length, skipped: skipped.length, items: reverted, skipped_items: skipped })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "bulk-price undo failed" })
  }
}
