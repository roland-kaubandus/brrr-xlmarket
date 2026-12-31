/**
 * /api/admin/xl-purchase-order/:id — üksik PO.
 *
 * GET   → backend detail. Roll: iga admin.
 * PATCH { status?, add_line? } → muuda staatust / lisa rida. Roll: admin VÕI ladu. Logitakse.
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

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  const { id } = await params
  try {
    const result = await medusaAdminFetch(`/admin/xl-purchase-order/${encodeURIComponent(id)}`)
    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "get failed" }, { status: 502 })
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "ladu"])) {
    return NextResponse.json({ ok: false, error: "Ostutellimused: ainult admin või ladu" }, { status: 403 })
  }
  const { id } = await params
  let body: Record<string, any>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  try {
    const result = await medusaAdminFetch<{ ok: boolean; order?: any; error?: string }>(
      `/admin/xl-purchase-order/${encodeURIComponent(id)}`,
      { method: "PATCH", body: { status: body.status ?? null, add_line: body.add_line ?? null } }
    )
    await logAction({
      session,
      channel: "api",
      action: "po.update",
      entityType: "purchase_order",
      entityId: id,
      detail: { status: body.status ?? null, add_line: !!body.add_line },
      ip: clientIp(req),
    })
    return NextResponse.json(result, { status: result.ok ? 200 : result.error === "Tellimust ei leitud" ? 404 : 400 })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "patch failed" }, { status: 502 })
  }
}
