/**
 * /api/admin/xl-product-lookup — storefront proxy → Medusa /admin/xl-product-lookup (B.4).
 *
 * Kaks-kihiline auth: (1) storefront admin-cookie (readAdminSession — iga roll, see on
 * ainult-lugemine sisemine tööriist), (2) medusaAdminFetch (teenuskonto). Ei logi
 * (ainult-lugemine; logAction on mutatsioonidele/rahale).
 */
import { NextRequest, NextResponse } from "next/server"
import { readAdminSession } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getMissingAdminEnv } from "@/lib/admin-env"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function GET(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) {
    return NextResponse.json(
      { ok: false, error: `Serveri seadistus puudulik. Puuduvad env-id: ${missing.join(", ")}` },
      { status: 503 }
    )
  }
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })

  const q = (req.nextUrl.searchParams.get("q") || "").trim()
  const limit = req.nextUrl.searchParams.get("limit") || "20"
  const qs = `?q=${encodeURIComponent(q)}&limit=${encodeURIComponent(limit)}`
  try {
    const data = await medusaAdminFetch(`/admin/xl-product-lookup${qs}`, { method: "GET" })
    return NextResponse.json(data)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "proxy failed" }, { status: 502 })
  }
}
