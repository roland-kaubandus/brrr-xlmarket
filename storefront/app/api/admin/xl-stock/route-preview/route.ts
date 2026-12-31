/**
 * /api/admin/xl-stock/route-preview — "oma enne dropshippi" marsruut (GET ?sku=&qty=).
 * Roll: iga admin (lugemine). Puhas lugemine, ei logita.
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
  const sku = (req.nextUrl.searchParams.get("sku") || "").trim()
  const qty = (req.nextUrl.searchParams.get("qty") || "1").trim()
  if (!sku) return NextResponse.json({ ok: false, error: "sku required" }, { status: 400 })
  try {
    const qs = `?sku=${encodeURIComponent(sku)}&qty=${encodeURIComponent(qty)}`
    const result = await medusaAdminFetch(`/admin/xl-stock/route-preview${qs}`)
    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "preview failed" }, { status: 502 })
  }
}
