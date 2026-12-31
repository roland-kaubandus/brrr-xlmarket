/**
 * /api/admin/xl-purchase-order/:id/receive — PO vastuvõtt (Järk 2b).
 *
 * POST { lines:[{line_id, qty, actual_cost_net_cents}] } → backend receive (kaalutud keskmine).
 *   Roll: admin VÕI ladu. actor = sessiooni e-post (HARD #8). Logitakse.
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

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "ladu"])) {
    return NextResponse.json({ ok: false, error: "Vastuvõtt: ainult admin või ladu" }, { status: 403 })
  }
  const { id } = await params
  let body: Record<string, any>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  if (!Array.isArray(body.lines) || body.lines.length === 0) {
    return NextResponse.json({ ok: false, error: "Vähemalt üks vastuvõtu-rida kohustuslik" }, { status: 400 })
  }
  try {
    const result = await medusaAdminFetch<{ ok: boolean; order?: any; error?: string }>(
      `/admin/xl-purchase-order/${encodeURIComponent(id)}/receive`,
      { method: "POST", body: { lines: body.lines, actor: session.email } }
    )
    await logAction({
      session,
      channel: "api",
      action: "po.receive",
      entityType: "purchase_order",
      entityId: id,
      detail: { lines: body.lines.length },
      ip: clientIp(req),
    })
    return NextResponse.json(result, { status: result.ok ? 200 : result.error === "Tellimust ei leitud" ? 404 : 400 })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "receive failed" }, { status: 502 })
  }
}
