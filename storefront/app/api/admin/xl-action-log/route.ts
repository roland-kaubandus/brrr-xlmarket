/**
 * /api/admin/xl-action-log — storefront proxy → Medusa backend /admin/xl-action-log (B.5).
 *
 * GET → tegevuste-logi vaade (/xl-admin/logi). Iga sisselogitud admin näeb logi.
 * (POST käib logAction SSoT kaudu otse backend-proxyst, mitte siit — see route = ainult vaade.)
 */

import { NextRequest, NextResponse } from "next/server"
import { readAdminSession, sessionHasRole } from "@/lib/admin-session"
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
  // Logi = tõe-allikas intsidendi-uurimisel → ainult admin (müük/ladu ei näe teiste tegevusi).
  if (!sessionHasRole(session, ["admin"])) {
    return NextResponse.json({ ok: false, error: "Ainult admin-roll näeb tegevuste-logi" }, { status: 403 })
  }
  const sp = req.nextUrl.searchParams
  const qs = new URLSearchParams()
  for (const k of ["limit", "offset", "entity_type", "entity_id", "actor_email"]) {
    const v = sp.get(k)
    if (v) qs.set(k, v)
  }
  try {
    const data = await medusaAdminFetch(`/admin/xl-action-log${qs.toString() ? `?${qs}` : ""}`, { method: "GET" })
    return NextResponse.json(data)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "proxy failed" }, { status: 502 })
  }
}
