import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { issueCreditNote } from "../lib/credit-note-issue.js"

// KREEDITARVE EI käivitu enam tagastuse VASTUVÕTMISEL (Tarmo loogikaparandus 2026-12-20):
// kui tagastus EI vasta (keeldume), oleks kreeditarve juba välja antud. UUS voog — kreeditarve +
// kiri AINULT "Vastab"=true kinnitamisel, SAMAS voos refund'iga (`xl-return-refund` route kutsub
// issueCreditNote otse). Receive-route EI emiteeri enam `order.return_received`.
//
// See subscriber jääb ÕHUKESE WRAPPERINA (ühilduvus + tulevik): kui `order.return_received` kunagi
// emiteeritakse, läheb kreeditarve SAMA jagatud SSoT-i kaudu (HARD RULE #5) — issueCreditNote on
// idempotentne (return_id-põhine number), seega topelt-väljastust EI teki.

export default async function returnReceivedHandler({
  event,
  container,
}: SubscriberArgs<{ order_id: string; return_id: string }>) {
  const { order_id: orderId, return_id: returnId } = event.data
  await issueCreditNote(container as any, { orderId, returnId })
}

export const config: SubscriberConfig = {
  event: "order.return_received",
}
