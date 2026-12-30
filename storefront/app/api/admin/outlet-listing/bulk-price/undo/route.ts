/**
 * /api/admin/outlet-listing/bulk-price/undo — Võta massihind tagasi proxy (Tarmo 2026-12-30).
 *
 * POST { bulk_op_id }
 *   → backend /admin/xl-outlet-listing/bulk-price/undo (taastab vanad hinnad)
 *
 * ROLL: admin | müük (hinna-töö). Logitakse (logAction).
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
    return NextResponse.json({ ok: false, error: "Outlet massihinna tagasivõtt: ainult admin või müük" }, { status: 403 })
  }

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }

  try {
    const result = await medusaAdminFetch<{ ok: boolean; reverted?: number; skipped?: number }>("/admin/xl-outlet-listing/bulk-price/undo", {
      method: "POST",
      body: { ...body, undone_by: session.email || null },
    })
    await logAction({
      session,
      channel: "api",
      action: "outlet.bulk_price_undo",
      entityType: "outlet_listing",
      entityId: String(body.bulk_op_id || ""),
      detail: { reverted: (result as any)?.reverted, skipped: (result as any)?.skipped },
      ip: clientIp(req),
    })
    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "bulk-price undo failed" }, { status: 502 })
  }
}
