/**
 * /api/admin/tarnetasu — storefront proxy → Medusa /admin/xl-supplier-shipping (Tarmo 2027-01-02).
 *
 * Sama kahe-kihiline muster kui pro-allahindlus: (1) gate admin-cookie'ga (readAdminSession),
 * (2) edasta medusaAdminFetch'iga. Tarnija tarnetasu HINNANG (EUR/tellimus) + kahjumi-värav.
 *
 * GET  ?supplier=vevor  → hinnang + yaml-default + ajalugu + kahjumi-seis
 * POST { supplier, value, reason, confirm? } → loss-check → salvesta (409 = kinnitust vaja)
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
      `/admin/xl-supplier-shipping?supplier=${encodeURIComponent(supplier)}`,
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
    const result = await medusaAdminFetch("/admin/xl-supplier-shipping", {
      method: "POST",
      body,
      cache: "no-store",
    })
    return NextResponse.json({ ok: true, actor: session.email, result })
  } catch (err) {
    // medusaAdminFetch viskab mitte-2xx puhul; kahjumi-värava 409 tuleb siit läbi.
    // Kanname staatuse + keha (loss-ülevaade) edasi, et UI saaks kinnitust küsida.
    const e = err as any
    const status = typeof e?.status === "number" ? e.status : 502
    const payload = e?.body ?? { error: err instanceof Error ? err.message : String(err) }
    return NextResponse.json({ ok: false, ...payload }, { status })
  }
}
