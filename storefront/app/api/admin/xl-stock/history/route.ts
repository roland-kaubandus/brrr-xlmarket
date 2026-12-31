/**
 * /api/admin/xl-stock/history — Ühe variandi liikumis-ajalugu (undo-nupu jaoks). GET ?variant_id=
 * Roll: iga admin (lugemine).
 */
import { NextRequest, NextResponse } from "next/server"
import { readAdminSession } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getMissingAdminEnv } from "@/lib/admin-env"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function GET(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  const variantId = (req.nextUrl.searchParams.get("variant_id") || "").trim()
  if (!variantId) return NextResponse.json({ ok: false, error: "variant_id required" }, { status: 400 })
  const limit = req.nextUrl.searchParams.get("limit") || "100"
  try {
    const result = await medusaAdminFetch(
      `/admin/xl-stock/history?variant_id=${encodeURIComponent(variantId)}&limit=${encodeURIComponent(limit)}`
    )
    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "history failed" }, { status: 502 })
  }
}
