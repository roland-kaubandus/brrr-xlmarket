/**
 * /api/admin/xl-stock/undo — Oma-lao liikumise/batch'i undo.
 * POST { movement_id } | { batch_id } → backend /admin/xl-stock/undo. Roll: admin VÕI ladu. Logitakse.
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
    return NextResponse.json({ ok: false, error: "Undo: ainult admin või ladu" }, { status: 403 })
  }
  let body: { movement_id?: string; batch_id?: string }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  const movementId = String(body.movement_id ?? "").trim()
  const batchId = String(body.batch_id ?? "").trim()
  if (!movementId && !batchId) return NextResponse.json({ ok: false, error: "movement_id või batch_id required" }, { status: 400 })

  try {
    const result = await medusaAdminFetch<{ ok: boolean; error?: string }>("/admin/xl-stock/undo", {
      method: "POST",
      body: { movement_id: movementId || undefined, batch_id: batchId || undefined, actor: session.email },
    })
    await logAction({
      session,
      channel: "api",
      action: "stock.undo",
      entityType: batchId ? "stock_batch" : "stock_movement",
      entityId: batchId || movementId,
      detail: { movement_id: movementId || null, batch_id: batchId || null },
      ip: clientIp(req),
    })
    return NextResponse.json(result, { status: result.ok ? 200 : 400 })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "undo failed" }, { status: 502 })
  }
}
