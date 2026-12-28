/**
 * /api/admin/pro-allahindlus — storefront proxy → Medusa /admin/xl-pro-discount (Moodul 4).
 *
 * Storefront'il pole otse-DB ligipääsu — seade elab backend route'is (xl_setting SSoT).
 * Proxy: (1) gate storefront admin-cookie'ga (readAdminSession), (2) edasta
 * medusaAdminFetch'iga (backend admin token). Sama kahe-kihiline muster kui calibration.
 *
 * GET  ?supplier=vevor  → praegune PRO-allahindlus + yaml-default + ajalugu
 * POST { supplier, value, reason } → salvesta (0 ≤ value < 1)
 */
import { NextRequest, NextResponse } from "next/server"
import { readAdminSession } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getMissingAdminEnv } from "@/lib/admin-env"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

function envGuard(): NextResponse | null {
  const missing = getMissingAdminEnv()
  if (missing.length) {
    return NextResponse.json(
      { ok: false, error: `Serveri seadistus puudulik. Puuduvad env-id: ${missing.join(", ")}` },
      { status: 503 }
    )
  }
  return null
}

export async function GET(req: NextRequest) {
  const envErr = envGuard()
  if (envErr) return envErr
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  try {
    const supplier = req.nextUrl.searchParams.get("supplier") || "vevor"
    const data = await medusaAdminFetch(
      `/admin/xl-pro-discount?supplier=${encodeURIComponent(supplier)}`,
      { cache: "no-store" }
    )
    return NextResponse.json({ ok: true, data })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 502 }
    )
  }
}

export async function POST(req: NextRequest) {
  const envErr = envGuard()
  if (envErr) return envErr
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })

  let body: any
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }

  try {
    const result = await medusaAdminFetch("/admin/xl-pro-discount", {
      method: "POST",
      body,
      cache: "no-store",
    })
    return NextResponse.json({ ok: true, actor: session.email, result })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 502 }
    )
  }
}
