/**
 * order-placed-stock.ts — Tellimus → oma-lao müük (Järk 2c).
 *
 * ERALDI subscriber (ei muuda order-placed.ts). order.placed → applyOrderSale: oma laos olevad
 * read müüakse LAOST (oma enne dropshippi, own-stock.ts), negatiivne 'sale' liikumine pearaamatusse.
 * Fail-open (HARD #6): viga EI blokeeri tellimust — Telegram hoiatab. Idempotentne (batch_id=orderId).
 */
import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { Client } from "pg"
import { notifyTelegram } from "../lib/telegram.js"
import { applyOrderSale, type OrderSaleLine } from "../lib/order-stock.js"
import { activeWarehouseLocationId } from "../lib/site-profile.js"

export default async function orderPlacedStockHandler({
  event,
  container,
}: SubscriberArgs<{ id: string }>) {
  const orderId = event.data.id
  const logger = container.resolve("logger")
  try {
    const locationId = activeWarehouseLocationId()
    if (!locationId || !process.env.DATABASE_URL) return // oma ladu seadistamata → vahele (ohutu)

    const query = container.resolve("query")
    const { data: [order] } = await query.graph({
      entity: "order",
      // NB: order-mooduli graph-is EI resolveeru `items.quantity` otse (tagastab undefined) —
      // kogus on `items.detail.quantity` all. Loeme sealt, fallback otse-väljale (robustsus).
      fields: ["id", "display_id", "items.variant_id", "items.variant_sku", "items.quantity", "items.detail.quantity"],
      filters: { id: orderId },
    })
    if (!order) return

    const lines: OrderSaleLine[] = ((order as { items?: unknown[] }).items || [])
      .map((it) => it as { variant_id?: string | null; variant_sku?: string | null; quantity?: number | null; detail?: { quantity?: number | null } })
      .map((it) => ({ ...it, _qty: Number(it.detail?.quantity ?? it.quantity) }))
      .filter((it) => it.variant_id && it._qty > 0)
      .map((it) => ({
        variantId: String(it.variant_id),
        sku: it.variant_sku ? String(it.variant_sku) : null,
        quantity: it._qty,
      }))
    if (!lines.length) return

    const pg = new Client({ connectionString: process.env.DATABASE_URL })
    await pg.connect()
    try {
      await pg.query("BEGIN")
      const r = await applyOrderSale(pg, {
        orderId,
        locationId,
        lines,
        actor: "order-placed-stock",
      })
      await pg.query("COMMIT")
      if (r.applied) {
        logger.info(`[STOCK-SALE] Tellimus ${orderId}: ${r.soldFromOwn} ühikut oma laost (${r.linesTouched} rida)`)
      }
    } catch (e) {
      await pg.query("ROLLBACK").catch(() => {})
      throw e
    } finally {
      await pg.end()
    }
  } catch (err) {
    const msg = (err as Error).message
    logger.error(`[STOCK-SALE] Oma-lao müük KUKKUS (${orderId}): ${msg}`)
    await notifyTelegram(`📦❌ Oma-lao müük KUKKUS tellimusel ${orderId}: ${msg}`).catch(() => {})
  }
}

export const config: SubscriberConfig = {
  event: "order.placed",
}
