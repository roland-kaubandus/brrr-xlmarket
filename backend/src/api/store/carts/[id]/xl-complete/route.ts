/**
 * POST /store/carts/:id/xl-complete — OMA-LAO-TEADLIK ostukorvi lõpetamine (Järk 2c, Tarmo 2026-12-31).
 *
 * PROBLEEM (Tarmo tuvastas acceptance (c) juures): kaks samaaegset ostu viimasele tükile → üks sai
 * laost, TEINE marsruutus dropshipi — AGA toode on VEVOR-feedis OTSAS (churned) → dropship EI ole
 * täidetav → vaikne täitmatu tellimus. Add-time oversell-värav (line-items-locked) ei püüa seda, sest
 * mõlemad lisasid korvi ENNE kui kumbki müük pearaamatusse jõudis (oma laoseis langeb alles order.placed'il).
 *
 * REEGEL (Tarmo): oma ladu → kui 0, siis dropship AINULT kui feed in_stock=true → muidu 409 selge teatega.
 *
 * LAHENDUS — see route on standard /complete race-turvaline superset:
 *   1. VÕTA SKU-põhine advisory-lukk (sorteeritud → ei deadlock'i) → serialiseerib viimase-tüki võidujooksu.
 *   2. Luku all loe oma laoseis + feed-seis. Kui rida ei mahu oma lattu (dropshipPortion>0) JA feed OTSAS →
 *      409 `own_stock_exceeded` (EI lõpeta). Feed laos → dropship katab → OK (fail-open ka feedi-vea korral).
 *   3. Lõpeta ostukorv (completeCartWorkflow, identne standard-route'iga, sh makse/vea-käsitlus).
 *   4. SAMA luku all rakenda oma-lao müük KOHE (applyOrderSale) → laoseis langeb ENNE luku vabastust →
 *      järgmine samaaegne päring loeb vähendatud seisu → saab õige 409. order.placed subscriber = idempotentne no-op.
 *
 * Fulfillable korvile käitub identselt standard /complete'iga. Lukk hoitakse ainult viimase-tüki
 * konkurentsi ajal (haruldane). HARD #5: marsruut tuleb AINSAST SSoT-ist (own-stock.ts routeLine + feed-availability).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules, ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"
import { completeCartWorkflowId } from "@medusajs/core-flows"
import { Client } from "pg"
import { ownStockBySku, routeLine } from "../../../../../lib/own-stock.js"
import { isOosFromFeed, loadFeedBySku, stockBuffer } from "../../../../../lib/feed-availability.js"
import { activeWarehouseLocationId } from "../../../../../lib/site-profile.js"
import { applyOrderSale, type OrderSaleLine } from "../../../../../lib/order-stock.js"

type CartLine = { variantId: string; sku: string | null; meta: Record<string, unknown> | null; qty: number }

const ORDER_FIELDS = [
  "id",
  "display_id",
  "email",
  "currency_code",
  "total",
  "item_total",
  "shipping_total",
  "tax_total",
  "metadata",
  "items.id",
  "items.title",
  "items.quantity",
  "items.unit_price",
  "items.variant_id",
  "shipping_address.first_name",
  "shipping_address.last_name",
  "shipping_address.address_1",
  "shipping_address.city",
  "shipping_address.postal_code",
  "shipping_address.country_code",
]

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const cartId = req.params.id
  const we = req.scope.resolve(Modules.WORKFLOW_ENGINE)
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const cartModule = req.scope.resolve(Modules.CART)
  const locationId = activeWarehouseLocationId()

  // ── Kogu korvi read: variant_id + quantity → SKU + toote metadata (feed-OTSAS tuvastuseks) ──
  let lines: CartLine[] = []
  if (locationId && process.env.DATABASE_URL) {
    const items = await cartModule.listLineItems(
      { cart_id: cartId },
      { select: ["id", "variant_id", "quantity"] }
    )
    const byVariant = new Map<string, number>()
    for (const it of items) {
      const vid = (it as { variant_id?: string }).variant_id
      const q = Number((it as { quantity?: number }).quantity) || 0
      if (vid && q > 0) byVariant.set(vid, (byVariant.get(vid) || 0) + q)
    }
    const variantIds = [...byVariant.keys()]
    if (variantIds.length) {
      const meta = new Client({ connectionString: process.env.DATABASE_URL })
      try {
        await meta.connect()
        const { rows } = await meta.query<{ id: string; sku: string | null; metadata: Record<string, unknown> | null }>(
          `SELECT v.id AS id, v.sku AS sku, p.metadata AS metadata
             FROM product_variant v JOIN product p ON p.id = v.product_id
            WHERE v.id = ANY($1) AND v.deleted_at IS NULL`,
          [variantIds]
        )
        const skuByVar = new Map(rows.map((r) => [r.id, r]))
        lines = variantIds.map((vid) => {
          const r = skuByVar.get(vid)
          return {
            variantId: vid,
            sku: r?.sku ? String(r.sku).trim() : null,
            meta: r?.metadata || null,
            qty: byVariant.get(vid) || 0,
          }
        })
      } finally {
        await meta.end().catch(() => {})
      }
    }
  }

  // ── Täidetavuse-värav + lõpetamine + oma-lao müük: KÕIK ühe advisory-luku all (race-turvaline) ──
  const pg = locationId && process.env.DATABASE_URL ? new Client({ connectionString: process.env.DATABASE_URL }) : null
  if (pg) await pg.connect()
  try {
    if (pg && lines.length) {
      await pg.query("BEGIN")
      // Lukud sorteeritud SKU-järjekorras → kaks korvi kattuvate SKU-dega ei deadlock'i.
      const lockKeys = [...new Set(lines.filter((l) => l.sku).map((l) => `${locationId}:${l.sku}`))].sort()
      for (const key of lockKeys) {
        await pg.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [key])
      }
      // Luku all: kas mõni rida on täitmatu (oma ei kata JA feed otsas)?
      const feed = loadFeedBySku()
      const buffer = stockBuffer()
      for (const line of lines) {
        if (!line.sku) continue // SKU-ta → ei saa oma laoseisu lugeda → dropship (fail-open)
        const { qty: ownQty } = await ownStockBySku(pg, line.sku, locationId)
        const r = routeLine(ownQty, line.qty)
        if (r.dropshipPortion <= 0) continue // oma ladu katab täielikult → OK
        // Dropship-osa olemas → täidetav AINULT kui feed laos. Feed otsas (ja ownQty=0 selle osa jaoks) → keeld.
        const feedOos = isOosFromFeed(line.sku, line.meta, feed, buffer, 0)
        if (feedOos) {
          await pg.query("ROLLBACK").catch(() => {})
          return res.status(409).json({
            code: "own_stock_exceeded",
            error:
              r.ownQty > 0
                ? `Laos on veel ainult ${r.ownQty} tk ja tarnijalt ei ole saadaval. Vähendage kogust.`
                : "See toode on laos otsas ega ole tarnijalt saadaval.",
            available: r.ownQty,
            sku: line.sku,
          })
        }
      }
    }

    // ── Lõpetamine (identne standard /complete-iga) ──
    const { errors, result, transaction } = await we.run(completeCartWorkflowId, {
      input: { id: cartId },
      throwOnError: false,
    })
    if (!transaction.hasFinished()) {
      if (pg) await pg.query("ROLLBACK").catch(() => {})
      throw new MedusaError(MedusaError.Types.CONFLICT, "Cart is already being completed by another request")
    }
    if (errors?.[0]) {
      const error = errors[0].error
      const statusOKErrors = [MedusaError.Types.PAYMENT_AUTHORIZATION_ERROR, MedusaError.Types.PAYMENT_REQUIRES_MORE_ERROR]
      if (pg) await pg.query("ROLLBACK").catch(() => {})
      if (!statusOKErrors.includes((error as { type?: string })?.type as never)) throw error
      const { data: cartData } = await query.graph({
        entity: "cart",
        fields: ["id", "email", "currency_code", "total", "items.id", "items.quantity"],
        filters: { id: cartId },
      })
      return res.status(200).json({
        type: "cart",
        cart: cartData[0],
        error: { message: error.message, name: error.name, type: (error as { type?: string }).type },
      })
    }

    // ── Oma-lao müük KOHE, sama luku all → laoseis langeb enne luku vabastust (race-turve) ──
    if (pg && lines.length) {
      try {
        const saleLines: OrderSaleLine[] = lines.map((l) => ({ variantId: l.variantId, sku: l.sku, quantity: l.qty }))
        await applyOrderSale(pg, { orderId: result.id, locationId, lines: saleLines, actor: "xl-complete" })
        await pg.query("COMMIT")
      } catch {
        // Müügi-pearaamat kukkus → tellimus on JUBA loodud → ROLLBACK ainult pearaamat;
        // order.placed subscriber taastab (idempotentne). Ei blokeeri tellimust (HARD #6).
        await pg.query("ROLLBACK").catch(() => {})
      }
    }

    const { data } = await query.graph({ entity: "order", fields: ORDER_FIELDS, filters: { id: result.id } })
    return res.status(200).json({ type: "order", order: data[0] })
  } finally {
    if (pg) await pg.end().catch(() => {})
  }
}
