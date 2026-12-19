/**
 * /api/admin/orders/return-review — B.6 samm 2: tagastuse ülevaatuse linnukesed.
 *
 * POST { return_id, order_id?, matches?, condition_ok?, note? }
 *   → upsert xl_return_review (backend). "vastab" / "seisukord" admin-hinnang.
 *
 * ROLL: admin VÕI müük (tagastuse-hindamine = müügi/klienditoe-töö). Logitakse (logAction).
 * Samm 3 (hiljem): matches=true → auto-refund (performRefund, idempotencyKey=return_id).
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
  if (!sessionHasRole(session, ["admin", "müük"])) {
    return NextResponse.json({ ok: false, error: "Tagastuse hindamine: ainult admin või müük" }, { status: 403 })
  }

  let body: {
    return_id?: string
    order_id?: string
    matches?: boolean | null
    condition_ok?: boolean | null
    note?: string | null
  }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  const returnId = String(body.return_id ?? "").trim()
  if (!returnId) return NextResponse.json({ ok: false, error: "return_id required" }, { status: 400 })

  try {
    const result = await medusaAdminFetch<{ ok: boolean; review?: any }>("/admin/xl-return-review", {
      method: "POST",
      body: {
        return_id: returnId,
        order_id: body.order_id ?? null,
        matches: body.matches ?? null,
        condition_ok: body.condition_ok ?? null,
        note: body.note ?? null,
        reviewed_by: session.email,
        reviewed_role: session.role,
      },
    })

    await logAction({
      session,
      channel: "api",
      action: "return.review",
      entityType: "return",
      entityId: returnId,
      detail: {
        order_id: body.order_id ?? null,
        matches: body.matches ?? null,
        condition_ok: body.condition_ok ?? null,
        has_note: Boolean(body.note),
      },
      ip: clientIp(req),
    })

    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "review failed" }, { status: 502 })
  }
}
