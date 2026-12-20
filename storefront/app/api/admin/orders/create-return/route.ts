/**
 * /api/admin/orders/create-return — B.6 samm 3: loo tagastus (RMA) tellimusele.
 *
 * POST { order_id, items:[{id,quantity,reason_id?,note?}], note? }
 *   → backend POST /admin/xl-order-return (begin→request→confirm, emiteerib AINULT
 *     order.return_requested — EI order.return_received, seega EI teki enneaegset kreeditarvet).
 *
 * ROLL: admin VÕI müük (tagastuse loomine = müügi/klienditoe-töö). Logitakse (logAction).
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

type ReturnItemInput = { id?: string; quantity?: number; reason_id?: string | null; note?: string | null }

export async function POST(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })

  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "müük"])) {
    return NextResponse.json({ ok: false, error: "Tagastuse loomine: ainult admin või müük" }, { status: 403 })
  }

  let body: { order_id?: string; items?: ReturnItemInput[]; note?: string | null }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }

  const orderId = String(body.order_id ?? "").trim()
  if (!orderId) return NextResponse.json({ ok: false, error: "order_id required" }, { status: 400 })

  const rawItems = Array.isArray(body.items) ? body.items : []
  const items = rawItems
    .map((it) => ({
      id: String(it.id ?? "").trim(),
      quantity: Number(it.quantity ?? 0),
      reason_id: it.reason_id ?? undefined,
      note: it.note ?? undefined,
    }))
    .filter((it) => it.id && Number.isFinite(it.quantity) && it.quantity > 0)

  if (!items.length) {
    return NextResponse.json({ ok: false, error: "Vähemalt üks toode (id + kogus > 0) vajalik" }, { status: 400 })
  }

  try {
    const result = await medusaAdminFetch<{ ok: boolean; return_id?: string; order_id?: string }>(
      "/admin/xl-order-return",
      {
        method: "POST",
        body: {
          order_id: orderId,
          items,
          note: body.note ?? null,
          created_by: session.email,
        },
      }
    )

    await logAction({
      session,
      channel: "api",
      action: "return.create",
      entityType: "order",
      entityId: orderId,
      detail: {
        return_id: result?.return_id ?? null,
        item_count: items.length,
        total_qty: items.reduce((s, it) => s + it.quantity, 0),
      },
      ip: clientIp(req),
      telegram: true,
      telegramText: `↩️ Tagastus loodud tellimusele #${orderId} (${items.length} rida) — ${session.email}`,
    })

    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "create-return failed" }, { status: 502 })
  }
}
