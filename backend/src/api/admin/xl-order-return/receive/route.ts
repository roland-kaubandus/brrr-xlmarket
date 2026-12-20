/**
 * /admin/xl-order-return/receive — B.6 samm 3: MÄRGI SAABUNUKS (received).
 *
 * POST { return_id, order_id, items: [{ id (order line item id), quantity }], created_by? }
 *   → receiveAndCompleteReturnOrderWorkflow (service.receiveReturn → received_quantity + received_at=now,
 *     status RECEIVED/PARTIALLY_RECEIVED) → SEEJÄREL emiteerime `order.return_received` KÄSITSI.
 *
 * ⚠️ MIKS käsitsi emit: receiveAndCompleteReturnOrderWorkflow SEAB received_at, AGA EI emiteeri
 *   `order.return_received` (ainult confirmReturnReceiveWorkflow teeb seda natiivselt). Kreeditarve-
 *   subscriber (return-received.ts) kuulab `order.return_received` → emiteerime selle ise, et
 *   kreeditarve + kiri käivituksid tegeliku received_quantity peal (mitte requested).
 *
 * Auth: teenuskonto (actor_id). Roll (admin|ladu) + logAction storefront-proxy's.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { receiveAndCompleteReturnOrderWorkflow } from "@medusajs/core-flows"
import { Modules } from "@medusajs/framework/utils"

interface ReceiveItemInput {
  id?: string // order line item id
  quantity?: number
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }

  const body = (req.body || {}) as {
    return_id?: string
    order_id?: string
    items?: ReceiveItemInput[]
    created_by?: string | null
  }
  const returnId = String(body.return_id ?? "").trim()
  const orderId = String(body.order_id ?? "").trim()
  if (!returnId) {
    res.status(400).json({ ok: false, error: "return_id required" })
    return
  }

  const items = (body.items || [])
    .map((i) => {
      const id = String(i?.id ?? "").trim()
      const quantity = Number(i?.quantity)
      if (!id || !(quantity > 0)) return null
      return { id, quantity }
    })
    .filter(Boolean) as Array<{ id: string; quantity: number }>

  if (!items.length) {
    res.status(400).json({ ok: false, error: "items required (id + quantity > 0)" })
    return
  }

  const createdBy = body.created_by ? String(body.created_by).slice(0, 320) : undefined
  const container = req.scope

  try {
    await receiveAndCompleteReturnOrderWorkflow(container).run({
      input: { return_id: returnId, items, created_by: createdBy },
    })

    // Emiteeri kreeditarve-event (receiveAndComplete ise ei emiteeri). order_id vaja subscriberile.
    let effectiveOrderId = orderId
    if (!effectiveOrderId) {
      try {
        const query = container.resolve("query") as any
        const { data } = await query.graph({ entity: "return", fields: ["order_id"], filters: { id: returnId } })
        effectiveOrderId = data?.[0]?.order_id || ""
      } catch {
        /* parim-pingutus */
      }
    }
    try {
      const eventBus = container.resolve(Modules.EVENT_BUS) as any
      await eventBus.emit({ name: "order.return_received", data: { order_id: effectiveOrderId, return_id: returnId } })
    } catch (e) {
      // Saabumine ON salvestatud (received_at), aga kreeditarve-event ei läinud → raporteeri, ÄRA murra.
      res.json({
        ok: true,
        return_id: returnId,
        received: items.length,
        credit_note_event: false,
        warn: e instanceof Error ? e.message : "emit failed",
      })
      return
    }

    res.json({ ok: true, return_id: returnId, received: items.length, credit_note_event: true })
  } catch (e) {
    res.status(502).json({ ok: false, error: e instanceof Error ? e.message : "receive return failed" })
  }
}
