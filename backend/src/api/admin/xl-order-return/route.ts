/**
 * /admin/xl-order-return — B.6 samm 3: LOO TAGASTUS (requested, EI veel saabunud).
 *
 * POST { order_id, items: [{ id (order line item id), quantity, reason_id?, note? }], note?, created_by? }
 *   → beginReturnOrderWorkflow → requestItemReturnWorkflow → confirmReturnRequestWorkflow
 *   → tagastus staatuses REQUESTED (received_at = NULL). Emiteerib AINULT `order.return_requested`.
 *
 * ⚠️ TEADLIK VALIK: EI kasuta `createAndCompleteReturnOrderWorkflow` — see emiteerib
 *   `order.return_received` KOHE (ka receive_now=false korral) → kreeditarve-subscriber
 *   (received_quantity=0 → fallback requested-kogusele) väljastaks kreeditarve ENNE kauba saabumist.
 *   Granulaarne begin→request→confirm emiteerib ainult REQUESTED. Kolm sammu:
 *   Loo → Saabus (ainult received_at) → Vastab (kreeditarve + raha SAMAS voos, Tarmo 2026-12-20).
 *   Receive EI väljasta enam kreeditarvet — alles "Vastab"=true kinnitab selle (keeldumisel kreeditarvet ei).
 *
 * Auth: teenuskonto (actor_id). Kirjutamine logitakse storefront-proxy's (logAction, B.5).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  beginReturnOrderWorkflow,
  requestItemReturnWorkflow,
  confirmReturnRequestWorkflow,
} from "@medusajs/core-flows"

interface ReturnItemInput {
  id?: string // order line item id (orli_...)
  quantity?: number
  reason_id?: string | null
  note?: string | null
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }

  const body = (req.body || {}) as {
    order_id?: string
    items?: ReturnItemInput[]
    note?: string | null
    created_by?: string | null
  }
  const orderId = String(body.order_id ?? "").trim()
  if (!orderId) {
    res.status(400).json({ ok: false, error: "order_id required" })
    return
  }

  const items = (body.items || [])
    .map((i) => {
      const id = String(i?.id ?? "").trim()
      const quantity = Number(i?.quantity)
      if (!id || !(quantity > 0)) return null
      return {
        id,
        quantity,
        ...(i.reason_id ? { reason_id: String(i.reason_id) } : {}),
        ...(i.note ? { note: String(i.note).slice(0, 2000) } : {}),
      }
    })
    .filter(Boolean) as Array<{ id: string; quantity: number; reason_id?: string; note?: string }>

  if (!items.length) {
    res.status(400).json({ ok: false, error: "items required (id + quantity > 0)" })
    return
  }

  const createdBy = body.created_by ? String(body.created_by).slice(0, 320) : undefined
  const container = req.scope

  try {
    // 1) ALUSTA tagastust (loob return + order_change return_request). Tulem = OrderChange (sisaldab return_id).
    const beginRes = await beginReturnOrderWorkflow(container).run({
      input: { order_id: orderId, created_by: createdBy, description: body.note || undefined },
    })
    const orderChange = beginRes.result as { return_id?: string } | undefined
    const returnId = orderChange?.return_id
    if (!returnId) {
      res.status(502).json({ ok: false, error: "begin-return ei tagastanud return_id" })
      return
    }

    // 2) LISA tagastatavad read (order line item id + kogus).
    await requestItemReturnWorkflow(container).run({
      input: { return_id: returnId, items },
    })

    // 3) KINNITA tagastuse-päring → staatus REQUESTED (received_at NULL). Emiteerib order.return_requested.
    await confirmReturnRequestWorkflow(container).run({
      input: { return_id: returnId, confirmed_by: createdBy },
    })

    res.json({ ok: true, return_id: returnId, order_id: orderId, items: items.length })
  } catch (e) {
    res.status(502).json({ ok: false, error: e instanceof Error ? e.message : "create return failed" })
  }
}
