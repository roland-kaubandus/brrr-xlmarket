/**
 * GET /xl-admin/aruanne/export?month=YYYY-MM&format=csv|xlsx|accountant
 *
 * Laadib kuu aruande CSV/Excel failina (accountant = raamatupidaja ZIP: Excel + PDF-id).
 * Gate: admin-sessioon (küpsis). Proxy backend
 * `/admin/xl-report?...&format=...` teenuskonto-tokeniga (medusaAdminFetchRaw) → striimib
 * baidid + content-disposition. Brauseri <a download> kutsub seda samast originist (küpsis).
 */
import { NextRequest, NextResponse } from "next/server"
import { readAdminSession } from "@/lib/admin-session"
import { medusaAdminFetchRaw } from "@/lib/medusa-admin"

export const dynamic = "force-dynamic"

export async function GET(req: NextRequest): Promise<NextResponse> {
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 })

  const sp = req.nextUrl.searchParams
  const format = (sp.get("format") || "xlsx").toLowerCase()
  const month = sp.get("month") || ""
  if (format !== "csv" && format !== "xlsx" && format !== "accountant") {
    return NextResponse.json({ error: "format peab olema csv, xlsx või accountant" }, { status: 400 })
  }
  const qs = new URLSearchParams()
  if (month) qs.set("month", month)
  qs.set("format", format)

  try {
    const backendRes = await medusaAdminFetchRaw(`/admin/xl-report?${qs.toString()}`)
    const buf = Buffer.from(await backendRes.arrayBuffer())
    const headers = new Headers()
    headers.set(
      "content-type",
      backendRes.headers.get("content-type") ||
        (format === "csv" ? "text/csv; charset=utf-8" : "application/octet-stream")
    )
    const cd = backendRes.headers.get("content-disposition")
    if (cd) headers.set("content-disposition", cd)
    headers.set("cache-control", "no-store")
    return new NextResponse(buf, { status: 200, headers })
  } catch (e) {
    const msg = e instanceof Error ? e.message : "eksport ebaõnnestus"
    return NextResponse.json({ error: msg }, { status: 502 })
  }
}
