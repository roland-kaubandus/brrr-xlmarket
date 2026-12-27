/**
 * /api/admin/order-tracking — Moodul 2 "Jälgimiskoodid / pakid" (proxy → backend xl-order-tracking).
 *
 * GET    ?order_id=...  → { ok, rows: [paki-read] }.
 * POST   { order_id, tracking_code, carrier?, tracking_url?, package_no? }  → lisa pakk + saada kiri.
 *          Tagastab { ok, row, email_sent, auto_dispatch }. auto_dispatch=true (1 toode×1) →
 *          klient kutsub /api/admin/orders/dispatch (erand 1 — esimene kood = väljastatud).
 * DELETE  { id }        → eemalda ekslik rida.
 *
 * ROLL: admin | ladu (väljastus = lao-töö). Logitakse (logAction, B.5). E-posti saatmine
 * elab BACKENDis (email.ts backend-only, HARD #5) — proxy ainult autendib + logib.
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

export async function GET(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length)
    return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })

  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "ladu", "müük"]))
    return NextResponse.json({ ok: false, error: "Vaatamine: ainult admin, ladu või müük" }, { status: 403 })

  const orderId = (req.nextUrl.searchParams.get("order_id") || "").trim()
  if (!orderId) return NextResponse.json({ ok: false, error: "order_id required" }, { status: 400 })

  try {
    const r = await medusaAdminFetch<{ ok: boolean; rows?: any[]; couriers?: any[]; error?: string }>(
      `/admin/xl-order-tracking?order_id=${encodeURIComponent(orderId)}`,
      { method: "GET" }
    )
    return NextResponse.json({ ok: true, rows: r.rows || [], couriers: r.couriers || [] })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "read failed" }, { status: 502 })
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length)
    return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })

  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "ladu"]))
    return NextResponse.json({ ok: false, error: "Jälgimiskoodi lisamine: ainult admin või ladu" }, { status: 403 })

  let body: { order_id?: string; tracking_code?: string; carrier?: string; tracking_url?: string; package_no?: number }
  try {
    body = (await req.json()) as typeof body
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  const orderId = String(body.order_id ?? "").trim()
  const trackingCode = String(body.tracking_code ?? "").trim()
  if (!orderId || !trackingCode)
    return NextResponse.json({ ok: false, error: "order_id + jälgimiskood nõutav" }, { status: 400 })

  try {
    const r = await medusaAdminFetch<{
      ok: boolean
      row?: any
      email_sent?: boolean
      auto_dispatch?: boolean
      error?: string
    }>("/admin/xl-order-tracking", {
      method: "POST",
      body: {
        order_id: orderId,
        tracking_code: trackingCode,
        carrier: body.carrier,
        tracking_url: body.tracking_url,
        package_no: body.package_no,
        actor_detail: session.email,
      },
    })
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error || "Lisamine ebaõnnestus" }, { status: 502 })

    await logAction({
      session,
      channel: "api",
      action: "order_tracking.add",
      entityType: "order",
      entityId: orderId,
      detail: { package_no: r.row?.package_no, tracking_code: trackingCode, email_sent: !!r.email_sent, auto_dispatch: !!r.auto_dispatch },
      ip: clientIp(req),
      telegram: true,
      telegramText: `📦 Jälgimiskood lisatud — tellimus ${orderId} · pakk ${r.row?.package_no} · ${trackingCode}${
        r.email_sent ? " (kiri saadetud)" : " (kiri EI läinud)"
      } (${session.email})`,
    })

    return NextResponse.json({ ok: true, row: r.row, email_sent: !!r.email_sent, auto_dispatch: !!r.auto_dispatch })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "add failed" }, { status: 502 })
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length)
    return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })

  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "ladu"]))
    return NextResponse.json({ ok: false, error: "Kustutamine: ainult admin või ladu" }, { status: 403 })

  let body: { id?: string; order_id?: string }
  try {
    body = (await req.json()) as typeof body
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  const id = String(body.id ?? "").trim()
  if (!id) return NextResponse.json({ ok: false, error: "id required" }, { status: 400 })

  try {
    const r = await medusaAdminFetch<{ ok: boolean; deleted?: number; error?: string }>("/admin/xl-order-tracking", {
      method: "DELETE",
      body: { id },
    })
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error || "Kustutamine ebaõnnestus" }, { status: 502 })

    await logAction({
      session,
      channel: "api",
      action: "order_tracking.delete",
      entityType: "order",
      entityId: body.order_id || id,
      detail: { tracking_id: id },
      ip: clientIp(req),
    })

    return NextResponse.json({ ok: true, deleted: r.deleted ?? 0 })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "delete failed" }, { status: 502 })
  }
}
