/**
 * /admin/xl-order-return/receive — B.6 samm 3: MÄRGI SAABUNUKS (received).
 *
 * POST { return_id, order_id, items: [{ id (order line item id), quantity }], created_by? }
 *   → receiveAndCompleteReturnOrderWorkflow (service.receiveReturn → received_quantity + received_at=now,
 *     status RECEIVED/PARTIALLY_RECEIVED). AINULT märgib saabunuks.
 *
 * ⚠️ KREEDITARVE EI käivitu siit (Tarmo loogikaparandus 2026-12-20). Varem emiteeris see route
 *   `order.return_received` → kreeditarve-subscriber saatis kreeditarve KOHE saabumisel. VALE: kui
 *   tagastus hiljem EI vasta (keeldume), oli kreeditarve juba välja antud. UUS voog — kreeditarve +
 *   kiri AINULT "Vastab"=true kinnitamisel, SAMAS voos refund'iga (`xl-return-refund` route). Seega
 *   siin EI emiteerita enam `order.return_received`.
 *
 * Auth: teenuskonto (actor_id). Roll (admin|ladu) + logAction storefront-proxy's.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { receiveAndCompleteReturnOrderWorkflow } from "@medusajs/core-flows"
import { makeReturnGuardClient, assertReturnActive } from "../../../../lib/return-guards.js"

/** Medusa v2 vead pole `instanceof Error` — loe `e.message` igalt kujult (vt xl-order-return/route.ts). */
function medusaErrMsg(e: unknown, fallback: string): string {
  if (e && typeof e === "object") {
    const m = (e as any).message
    if (typeof m === "string" && m.trim()) return m
  }
  if (typeof e === "string" && e.trim()) return e
  return fallback
}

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

  // orderId on logimiseks/vastuseks; kreeditarvet siit EI käivitata.
  void orderId

  // 🛡 TÜHISTATUD-TAGASTUSE VÄRAV (2026-12-21, #49/#10 intsident): tühistatud tagastust EI saa
  //   märkida saabunuks. (Juur: tühistatud #10 näitas aktiivseid nuppe → "Saabus" klõbiti.)
  {
    const gc = makeReturnGuardClient()
    try {
      await gc.connect()
      const active = await assertReturnActive(gc, returnId)
      if (!active.active) {
        res.status(409).json({ ok: false, error: active.error })
        return
      }
    } catch (ge) {
      console.error(`[xl-order-return/receive] guard DB error return=${returnId}: ${medusaErrMsg(ge, "guard failed")}`)
    } finally {
      await gc.end().catch(() => {})
    }
  }

  try {
    await receiveAndCompleteReturnOrderWorkflow(container).run({
      input: { return_id: returnId, items, created_by: createdBy },
    })

    // AINULT märgitud saabunuks (received_at + received_quantity). Kreeditarve + raha-tagastus
    // käivituvad hiljem "Vastab"=true kinnitamisel (xl-return-refund) — MITTE siin.
    res.json({ ok: true, return_id: returnId, received: items.length })
  } catch (e) {
    res.status(502).json({ ok: false, error: medusaErrMsg(e, "receive return failed") })
  }
}
