/**
 * /api/admin/outlet-listing/bulk-price — Outlet massihind proxy (Tarmo 2026-12-29).
 *
 * POST { outlet_product_ids[] | batch_id, mode:"fixed"|"discount_pct", value }
 *   → backend /admin/xl-outlet-listing/bulk-price (uuendab hinnad korraga)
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
    return NextResponse.json({ ok: false, error: "Outlet massihind: ainult admin või müük" }, { status: 403 })
  }

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }

  try {
    const result = await medusaAdminFetch<{ ok: boolean; updated?: number; bulk_op_id?: string }>("/admin/xl-outlet-listing/bulk-price", {
      method: "POST",
      body: { ...body, created_by: session.email || null },
    })
    await logAction({
      session,
      channel: "api",
      action: "outlet.bulk_price",
      entityType: "outlet_listing",
      entityId: String(body.batch_id || (Array.isArray(body.outlet_product_ids) ? body.outlet_product_ids.join(",").slice(0, 200) : "")),
      detail: { mode: body.mode, value: body.value, updated: (result as any)?.updated, bulk_op_id: (result as any)?.bulk_op_id },
      ip: clientIp(req),
    })
    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "bulk-price failed" }, { status: 502 })
  }
}

// GET — viimased massitööd (UI "Võta massihind tagasi" nimekiri).
export async function GET(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "müük"])) {
    return NextResponse.json({ ok: false, error: "Outlet massihind: ainult admin või müük" }, { status: 403 })
  }
  const limit = req.nextUrl.searchParams.get("limit") || "10"
  try {
    const result = await medusaAdminFetch(`/admin/xl-outlet-listing/bulk-price?limit=${encodeURIComponent(limit)}`, { method: "GET" })
    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "bulk-price list failed" }, { status: 502 })
  }
}
