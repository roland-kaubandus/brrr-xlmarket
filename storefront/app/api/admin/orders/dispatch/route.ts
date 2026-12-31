/**
 * /api/admin/orders/dispatch — B.6 samm 2: tellimuse VÄLJASTUS (fulfillment).
 *
 * POST { order_id }  → loob Medusa fulfillment'i KÕIGILE veel-väljastamata ridadele.
 *   Fulfillment loomine emiteerib `order.fulfillment_created` → order-shipped.ts saadab
 *   kliendile saatmiskinnituse (olemasolev voog). Parim-pingutus: märgib ka saadetuks.
 *
 * ROLL: admin VÕI ladu (väljastus = lao-töö). Logitakse (logAction, B.5).
 */
import { NextRequest, NextResponse } from "next/server"
import { readAdminSession, sessionHasRole } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getMissingAdminEnv } from "@/lib/admin-env"
import { logAction } from "@/lib/admin-actions"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

function clientIp(req: NextRequest): string | null {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || null
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })

  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "ladu"])) {
    return NextResponse.json({ ok: false, error: "Väljastus: ainult admin või ladu" }, { status: 403 })
  }

  let body: { order_id?: string; items?: { id?: string; quantity?: number }[] }
  try {
    body = (await req.json()) as { order_id?: string; items?: { id?: string; quantity?: number }[] }
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  const orderId = String(body.order_id ?? "").trim()
  if (!orderId) return NextResponse.json({ ok: false, error: "order_id required" }, { status: 400 })

  // 2d: valikuline items-alamhulk (oma-lao väljastus pakkimisnimekirjast) — iga rida
  // peab olema ⊆ veel-väljastamata kogustest. Puudub → KÕIK veel-väljastamata (senine voog).
  const requestedSubset = Array.isArray(body.items)
    ? body.items
        .map((i) => ({ id: String(i?.id ?? "").trim(), quantity: Math.floor(Number(i?.quantity) || 0) }))
        .filter((i) => i.id && i.quantity > 0)
    : null

  try {
    // Loe tellimuse read + olemasolevad fulfillment'id → leia veel-väljastamata kogused.
    const { order } = await medusaAdminFetch<{ order: any }>(
      // "*items" (mitte eksplitsiitne items.quantity) — vajalik, et Medusa v2
      // versiooni-dekoratsioon populeeriks items.quantity; muidu quantity=undefined
      // → remaining=NaN → "Kõik read on juba väljastatud" vale-409. (fix 2026-12-20)
      `/admin/orders/${encodeURIComponent(orderId)}?fields=id,display_id,fulfillment_status,*items`,
      { method: "GET" }
    )
    if (!order) return NextResponse.json({ ok: false, error: "Tellimust ei leitud" }, { status: 404 })

    // Veel-väljastamata kogused rea kohta (id → remaining).
    const remainingById = new Map<string, number>()
    for (const i of order.items || []) {
      const already = Number(i?.detail?.fulfilled_quantity ?? 0)
      const remaining = Number(i.quantity) - already
      if (remaining > 0) remainingById.set(String(i.id), remaining)
    }

    let items: { id: string; quantity: number }[]
    if (requestedSubset && requestedSubset.length) {
      // Valideeri alamhulk: iga id olemas + quantity ≤ remaining (clamp ohutuks).
      items = []
      for (const r of requestedSubset) {
        const rem = remainingById.get(r.id) ?? 0
        if (rem <= 0) continue
        items.push({ id: r.id, quantity: Math.min(r.quantity, rem) })
      }
      if (!items.length) {
        return NextResponse.json(
          { ok: false, error: "Valitud read on juba väljastatud või ei kuulu sellele tellimusele" },
          { status: 409 }
        )
      }
    } else {
      items = [...remainingById.entries()].map(([id, quantity]) => ({ id, quantity }))
    }

    if (!items.length) {
      return NextResponse.json({ ok: false, error: "Kõik read on juba väljastatud" }, { status: 409 })
    }

    const created = await medusaAdminFetch<{ order?: any }>(
      `/admin/orders/${encodeURIComponent(orderId)}/fulfillments`,
      { method: "POST", body: { items } }
    )

    // Parim-pingutus: märgi saadetuks (ei blokeeri — fulfillment ise on juba loodud).
    let shipped = false
    try {
      const fid = created?.order?.fulfillments?.slice(-1)?.[0]?.id
      if (fid) {
        await medusaAdminFetch(`/admin/orders/${encodeURIComponent(orderId)}/fulfillments/${fid}/shipments`, {
          method: "POST",
          body: { items },
        })
        shipped = true
      }
    } catch {
      /* saadetuks-märkimine kukkus — fulfillment siiski loodud, e-kiri läks */
    }

    await logAction({
      session,
      channel: "api",
      action: "order.dispatch",
      entityType: "order",
      entityId: orderId,
      detail: { display_id: order.display_id, items: items.length, shipped },
      ip: clientIp(req),
      telegram: true,
      telegramText: `📦 Väljastus #${order.display_id} — ${items.length} rida (${session.email})`,
    })

    return NextResponse.json({ ok: true, dispatched: items.length, shipped })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "dispatch failed" }, { status: 502 })
  }
}
