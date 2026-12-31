/**
 * /api/admin/xl-purchase-order — Ostutellimused (Järk 2b).
 *
 * GET  ?status=&limit= → backend list. Roll: iga admin (lugemine).
 * POST { supplier_slug?, reference?, note?, lines:[...] } → loo draft PO. Roll: admin VÕI ladu. Logitakse.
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
  const status = req.nextUrl.searchParams.get("status") || ""
  const limit = req.nextUrl.searchParams.get("limit") || ""
  const qs = new URLSearchParams()
  if (status) qs.set("status", status)
  if (limit) qs.set("limit", limit)
  const q = qs.toString() ? `?${qs.toString()}` : ""
  try {
    const result = await medusaAdminFetch(`/admin/xl-purchase-order${q}`)
    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "list failed" }, { status: 502 })
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "ladu"])) {
    return NextResponse.json({ ok: false, error: "Ostutellimused: ainult admin või ladu" }, { status: 403 })
  }
  let body: Record<string, any>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  if (!Array.isArray(body.lines) || body.lines.length === 0) {
    return NextResponse.json({ ok: false, error: "Vähemalt üks rida kohustuslik" }, { status: 400 })
  }
  try {
    const result = await medusaAdminFetch<{ ok: boolean; order?: any; error?: string }>("/admin/xl-purchase-order", {
      method: "POST",
      body: {
        supplier_slug: body.supplier_slug ?? null,
        reference: body.reference ?? null,
        note: body.note ?? null,
        lines: body.lines,
        actor: session.email,
      },
    })
    await logAction({
      session,
      channel: "api",
      action: "po.create",
      entityType: "purchase_order",
      entityId: result.order?.id ?? "",
      detail: { supplier_slug: body.supplier_slug ?? null, lines: body.lines.length },
      ip: clientIp(req),
    })
    return NextResponse.json(result, { status: result.ok ? 200 : 400 })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "create failed" }, { status: 502 })
  }
}
