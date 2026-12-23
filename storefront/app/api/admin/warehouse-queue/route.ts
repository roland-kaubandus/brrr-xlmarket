/**
 * /api/admin/warehouse-queue — RMA F2 lao-vaade: märgi käideldud / undo.
 *
 * POST { return_id, done:boolean } → backend /admin/xl-warehouse-queue (disposition_done).
 *   ROLL: admin VÕI ladu (lao-töö). Logitakse (logAction, undo-nähtav).
 *
 * LUGEMINE (GET) käib server-component'is (medusaAdminFetch, teenuskonto) → siin ainult kirjutus.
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
    return NextResponse.json({ ok: false, error: "Lao-järjekord: ainult admin või ladu" }, { status: 403 })
  }

  let body: { return_id?: string; done?: boolean }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  const returnId = String(body.return_id ?? "").trim()
  if (!returnId) return NextResponse.json({ ok: false, error: "return_id required" }, { status: 400 })
  const done = body.done === true

  try {
    const result = await medusaAdminFetch<{ ok: boolean; review?: any }>("/admin/xl-warehouse-queue", {
      method: "POST",
      body: { return_id: returnId, done },
    })
    await logAction({
      session,
      channel: "api",
      action: done ? "warehouse.done" : "warehouse.undo",
      entityType: "return",
      entityId: returnId,
      detail: { done },
      ip: clientIp(req),
    })
    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "update failed" }, { status: 502 })
  }
}
