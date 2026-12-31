/**
 * order-canceled-stock.ts — Tellimuse tühistus → oma-lao müük tagasi (Järk 2c).
 *
 * order.canceled → reverseOrderSale = undoBatch(orderId): kõik 'sale' read undone → oma laoseis
 * taastub, COGS ei arvesta tühistatud müüki. (TAGASTUS on ERALDI — positiivne 'return' liikumine
 * warehouse-queue restock'ist; müük jääb, kaup tuleb füüsiliselt tagasi.)
 * Fail-open (HARD #6): viga EI katkesta tühistust — Telegram hoiatab. Idempotentne (undoBatch no-op).
 */
import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { Client } from "pg"
import { notifyTelegram } from "../lib/telegram.js"
import { reverseOrderSale } from "../lib/order-stock.js"

export default async function orderCanceledStockHandler({
  event,
  container,
}: SubscriberArgs<{ id: string }>) {
  const orderId = event.data.id
  const logger = container.resolve("logger")
  try {
    if (!process.env.DATABASE_URL) return
    const pg = new Client({ connectionString: process.env.DATABASE_URL })
    await pg.connect()
    try {
      await pg.query("BEGIN")
      const n = await reverseOrderSale(pg, orderId, "order-canceled-stock")
      await pg.query("COMMIT")
      if (n > 0) logger.info(`[STOCK-CANCEL] Tellimus ${orderId}: müük tagasi (${n} variant/lao paari)`)
    } catch (e) {
      await pg.query("ROLLBACK").catch(() => {})
      throw e
    } finally {
      await pg.end()
    }
  } catch (err) {
    const msg = (err as Error).message
    logger.error(`[STOCK-CANCEL] Müügi-tühistus KUKKUS (${orderId}): ${msg}`)
    await notifyTelegram(`📦❌ Oma-lao müügi-tühistus KUKKUS tellimusel ${orderId}: ${msg}`).catch(() => {})
  }
}

export const config: SubscriberConfig = {
  event: "order.canceled",
}
