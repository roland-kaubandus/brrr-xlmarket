/**
 * /api/admin/supplier-return — Moodul 5 "Tarnijale tagasi" proxy.
 *
 * GET  ?return_ids=a,b,c  (või ?order_id=<id>)
 *   → { ok, rows: { [return_id]: {...} }, return_urls: { [supplier_slug]: url|null } }
 *
 * POST { return_id, order_id?, supplier_slug, supplier_return_no?, status?, submitted_at?, resolved_at?, note? }
 *   → UPSERT tarnija-tagastuse kirje. Logitakse (logAction) + Telegram. updated_by = session.email.
 *
 * ROLL: admin | müük | ladu (tarnija-tagastus = müügi/klienditoe + lao-töö).
 */
import { NextRequest, NextResponse } from "next/server"
import { readAdminSession, sessionHasRole } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getMissingAdminEnv } from "@/lib/admin-env"
import { logAction } from "@/lib/admin-actions"
import { isSupplierReturnStatus, supplierReturnStatusLabel } from "@/lib/supplier-return-taxonomy"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

function clientIp(req: NextRequest): string | null {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || null
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length)
    return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })

  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "müük", "ladu"]))
    return NextResponse.json({ ok: false, error: "Puudub õigus" }, { status: 403 })

  const returnIds = (req.nextUrl.searchParams.get("return_ids") || "").trim()
  const orderId = (req.nextUrl.searchParams.get("order_id") || "").trim()
  if (!returnIds && !orderId)
    return NextResponse.json({ ok: false, error: "return_ids või order_id nõutav" }, { status: 400 })

  const qs = returnIds
    ? `return_ids=${encodeURIComponent(returnIds)}`
    : `order_id=${encodeURIComponent(orderId)}`
  try {
    const r = await medusaAdminFetch<{ ok: boolean; rows?: any; return_urls?: any; error?: string }>(
      `/admin/xl-supplier-return?${qs}`,
      { method: "GET" }
    )
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error || "Laadimine ebaõnnestus" }, { status: 502 })
    return NextResponse.json({ ok: true, rows: r.rows || {}, return_urls: r.return_urls || {} })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "load failed" }, { status: 502 })
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length)
    return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })

  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "müük", "ladu"]))
    return NextResponse.json({ ok: false, error: "Tarnija-tagastus: ainult admin, müük või ladu" }, { status: 403 })

  let body: {
    return_id?: string
    order_id?: string
    supplier_slug?: string
    supplier_return_no?: string
    status?: string
    submitted_at?: string
    resolved_at?: string
    note?: string
  }
  try {
    body = (await req.json()) as typeof body
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  const returnId = String(body.return_id ?? "").trim()
  const supplierSlug = String(body.supplier_slug ?? "").trim()
  if (!returnId || !supplierSlug)
    return NextResponse.json({ ok: false, error: "return_id + supplier_slug nõutav" }, { status: 400 })
  const status = String(body.status ?? "esitatud").trim()
  if (!isSupplierReturnStatus(status))
    return NextResponse.json({ ok: false, error: `Tundmatu staatus: ${status}` }, { status: 400 })

  try {
    const r = await medusaAdminFetch<{ ok: boolean; row?: any; error?: string }>("/admin/xl-supplier-return", {
      method: "POST",
      body: {
        return_id: returnId,
        order_id: body.order_id,
        supplier_slug: supplierSlug,
        supplier_return_no: body.supplier_return_no,
        status,
        submitted_at: body.submitted_at,
        resolved_at: body.resolved_at,
        note: body.note,
        updated_by: session.email,
      },
    })
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error || "Salvestus ebaõnnestus" }, { status: 502 })

    await logAction({
      session,
      channel: "api",
      action: "supplier_return.save",
      entityType: "return",
      entityId: returnId,
      detail: {
        order_id: body.order_id || null,
        supplier_slug: supplierSlug,
        supplier_return_no: body.supplier_return_no || null,
        status,
      },
      ip: clientIp(req),
      telegram: true,
      telegramText: `↩️ Tarnija-tagastus: ${returnId} · ${supplierSlug} · ${supplierReturnStatusLabel(status)}${
        body.supplier_return_no ? ` · nr ${body.supplier_return_no}` : ""
      } (${session.email})`,
    })

    return NextResponse.json({ ok: true, row: r.row })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "save failed" }, { status: 502 })
  }
}
