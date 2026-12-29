/**
 * /api/admin/outlet-listing — Outlet-kuulutuse looja proxy (Tarmo 2026-12-29).
 *
 * GET  ?return_id=<id>   → backend eeltäide (allikas + olemas-kuulutus)
 * GET  ?batch_id=<id>    → backend partii-kuulutused
 * POST (create)          → loob Outlet-toote + müügiseose (xl_outlet_listing[+_source])
 * POST { action:"undo" } → pehme undo (keelatud kui müüdud, backend 409)
 *
 * ROLL: admin | ladu | müük (lao/müügi-töö). Kirjutused logitakse (logAction, undo-nähtav).
 * Lugemine + kirjutus käivad teenuskonto-auth'iga (medusaAdminFetch).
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

export async function GET(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "ladu", "müük"])) {
    return NextResponse.json({ ok: false, error: "Outlet: ainult admin, ladu või müük" }, { status: 403 })
  }
  const returnId = (req.nextUrl.searchParams.get("return_id") || "").trim()
  const batchId = (req.nextUrl.searchParams.get("batch_id") || "").trim()
  const all = (req.nextUrl.searchParams.get("all") || "").trim() === "1"
  const qs = all ? "all=1" : returnId ? `return_id=${encodeURIComponent(returnId)}` : batchId ? `batch_id=${encodeURIComponent(batchId)}` : ""
  if (!qs) return NextResponse.json({ ok: false, error: "return_id, batch_id või all=1 nõutav" }, { status: 400 })
  try {
    const result = await medusaAdminFetch(`/admin/xl-outlet-listing?${qs}`, { method: "GET" })
    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "read failed" }, { status: 502 })
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "ladu", "müük"])) {
    return NextResponse.json({ ok: false, error: "Outlet: ainult admin, ladu või müük" }, { status: 403 })
  }

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }

  // actor → backend (logi + created_by). HARD #8: masin-test = claude-code-test, muidu sessiooni e-post.
  const actor = session.email || "unknown"
  const role = session.role || null
  const isUndo = String(body.action || "") === "undo"
  const payload = { ...body, created_by: actor, created_by_role: role }

  try {
    const result = await medusaAdminFetch<{ ok: boolean; [k: string]: unknown }>("/admin/xl-outlet-listing", {
      method: "POST",
      body: payload,
    })
    await logAction({
      session,
      channel: "api",
      action: isUndo ? "outlet.undo" : "outlet.create",
      entityType: "outlet_listing",
      entityId: String((result as any)?.outlet_product_id || body.outlet_product_id || (Array.isArray(body.return_ids) ? body.return_ids.join(",") : body.return_id) || ""),
      detail: isUndo ? { outlet_product_id: body.outlet_product_id } : { condition: body.condition, price: body.listing_price_cents, qty: (result as any)?.qty },
      ip: clientIp(req),
    })
    return NextResponse.json(result)
  } catch (e) {
    const status = (e as any)?.status === 409 ? 409 : 502
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "create failed" }, { status })
  }
}
