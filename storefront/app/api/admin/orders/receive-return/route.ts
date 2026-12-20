/**
 * /api/admin/orders/receive-return — B.6 samm 3: märgi tagastus saabunuks (laovastuvõtt).
 *
 * POST { return_id, order_id?, items:[{id,quantity}] }
 *   → backend POST /admin/xl-order-return/receive (receiveAndComplete → received_at +
 *     manuaalne order.return_received emit → kreeditarve + kiri kliendile).
 *
 * ROLL: admin VÕI ladu (füüsiline vastuvõtt = lao-töö). Logitakse (logAction, telegram).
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

type ReceiveItemInput = { id?: string; quantity?: number }

export async function POST(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })

  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "ladu"])) {
    return NextResponse.json({ ok: false, error: "Tagastuse vastuvõtt: ainult admin või ladu" }, { status: 403 })
  }

  let body: { return_id?: string; order_id?: string; items?: ReceiveItemInput[] }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }

  const returnId = String(body.return_id ?? "").trim()
  if (!returnId) return NextResponse.json({ ok: false, error: "return_id required" }, { status: 400 })

  const rawItems = Array.isArray(body.items) ? body.items : []
  const items = rawItems
    .map((it) => ({ id: String(it.id ?? "").trim(), quantity: Number(it.quantity ?? 0) }))
    .filter((it) => it.id && Number.isFinite(it.quantity) && it.quantity > 0)

  if (!items.length) {
    return NextResponse.json({ ok: false, error: "Vähemalt üks toode (id + kogus > 0) vajalik" }, { status: 400 })
  }

  try {
    const result = await medusaAdminFetch<{ ok: boolean; return_id?: string; credit_note_event?: boolean }>(
      "/admin/xl-order-return/receive",
      {
        method: "POST",
        body: {
          return_id: returnId,
          order_id: body.order_id ?? null,
          items,
          created_by: session.email,
        },
      }
    )

    await logAction({
      session,
      channel: "api",
      action: "return.receive",
      entityType: "return",
      entityId: returnId,
      detail: {
        order_id: body.order_id ?? null,
        item_count: items.length,
        total_qty: items.reduce((s, it) => s + it.quantity, 0),
        credit_note_event: result?.credit_note_event ?? null,
      },
      ip: clientIp(req),
      telegram: true,
      telegramText: `📥 Tagastus saabunuks märgitud ${returnId} (${items.length} rida) — ${session.email}`,
    })

    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "receive-return failed" }, { status: 502 })
  }
}
