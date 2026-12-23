import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { sendShippingConfirmation, type OrderData } from "../lib/email.js"
import { notifyTelegram } from "../lib/telegram.js"

export default async function orderShippedHandler({
  event,
  container,
}: SubscriberArgs<{ order_id?: string; id?: string; fulfillment_id?: string }>) {
  // Medusa v2 core-flow emitEventStep payload for "order.fulfillment_created"
  // is { order_id, fulfillment_id } — there is NO event.data.id. Kui loeme
  // event.data.id (undefined), muutub filters:{id:undefined} filtrituks ÄRA
  // (ignoreeritakse) → query tagastab ESIMESE tellimuse (#1) → vale saaja.
  const orderId = event.data.order_id ?? event.data.id
  const logger = container.resolve("logger")

  if (!orderId) {
    logger.warn(
      `[EMAIL] order.fulfillment_created ilma order_id-ta (data=${JSON.stringify(event.data)}) — saatmiskiri vahele jäetud`
    )
    return
  }

  try {
    const query = container.resolve("query")
    const { data: [order] } = await query.graph({
      entity: "order",
      fields: [
        "id",
        "display_id",
        "email",
        "total",
        "currency_code",
        "items.*",
        "shipping_address.*",
        "fulfillments.labels.*",
      ],
      filters: { id: orderId },
    })

    if (!order) {
      logger.warn(`[EMAIL] Order ${orderId} not found for shipping notification`)
      return
    }

    // Medusa v2: jälgimisinfo on fulfillment.labels[] (tracking_number/tracking_url), MITTE tracking_links
    // (tracking_links ei ole päritav relatsioon → query viskas "Entity 'Fulfillment' does not have property 'tracking_links'").
    const trackingNumber = (order as any).fulfillments?.[0]?.labels?.[0]?.tracking_number

    await sendShippingConfirmation(order as unknown as OrderData, trackingNumber)
    logger.info(`[EMAIL] Shipping confirmation sent for ${orderId}`)
  } catch (err) {
    // FAIL-LOUD (parity order-placed.ts): saatmiskiri kukkus → klient ei tea, et pakk teel →
    // nähtav Telegram, et admin saaks käsitsi teavitada.
    const msg = (err as Error).message
    logger.error(`[EMAIL] Failed to send shipping confirmation: ${msg}`)
    await notifyTelegram(`📦❌ Saatmiskiri KUKKUS tellimusel ${orderId}: ${msg}`).catch(() => {})
  }
}

export const config: SubscriberConfig = {
  event: "order.fulfillment_created",
}
