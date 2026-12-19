/**
 * /api/admin-konto/info — AVALIK (ilma sessioonita): token → { email, purpose } (B.5).
 *
 * Kasutab avalik parooli-seadmise leht (/admin-konto?token=...). Kaitse = token ise.
 * medusaAdminFetch (teenuskonto) autendib backend /admin/* vastu; invite-token on
 * kasutaja-identiteedi värav. HARD RULE #11: token tuleb query-st, EI logita.
 */

import { NextRequest, NextResponse } from "next/server"
import { medusaAdminFetch } from "@/lib/medusa-admin"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function GET(req: NextRequest): Promise<NextResponse> {
  const token = req.nextUrl.searchParams.get("token") || ""
  if (!token) return NextResponse.json({ ok: false, error: "token puudub" }, { status: 400 })
  try {
    const data = await medusaAdminFetch<{ ok: boolean; email?: string; purpose?: string }>(
      `/admin/xl-users/invite-info?token=${encodeURIComponent(token)}`,
      { method: "GET" }
    )
    return NextResponse.json(data, { status: data.ok ? 200 : 404 })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "info failed" }, { status: 502 })
  }
}
