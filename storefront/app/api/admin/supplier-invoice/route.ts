/**
 * /api/admin/supplier-invoice — Moodul 3 "Tarnija arve".
 *
 * GET  ?order_id=... → { ok, buyer_vat_id, suppliers: [{ supplier_slug, name, vat_id, reverse_charge,
 *        invoice_no, invoice_net_cents, invoice_shipping_cents, invoice_received_at, invoice_by,
 *        line_count, invoiced_line_count }] }
 *   Tellimuses esinevad tarnijad + arve-olek + KM-profiil (0% pöördmaksustamine, KMKR).
 *
 * POST { order_id, supplier_slug, invoice_net_cents, invoice_shipping_cents?, invoice_no? }
 *   → backend jaotab toodete neto ridadele (cost_source='invoice', "✓ arvelt") + salvestab arve.
 *   Logitakse + Telegram. ROLL: admin | müük (kulu-andmed on tundlikud).
 *
 * invoice_net_cents = TOODETE neto (KM-ta). KM 0% pöördmaksustamine on tarnija-konstant (backend).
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
  if (!sessionHasRole(session, ["admin", "müük"]))
    return NextResponse.json({ ok: false, error: "Puudub õigus" }, { status: 403 })

  const orderId = (req.nextUrl.searchParams.get("order_id") || "").trim()
  if (!orderId) return NextResponse.json({ ok: false, error: "order_id nõutav" }, { status: 400 })

  try {
    const r = await medusaAdminFetch<{ ok: boolean; suppliers?: any[]; buyer_vat_id?: string | null; error?: string }>(
      `/admin/xl-supplier-invoice?order_id=${encodeURIComponent(orderId)}`,
      { method: "GET" }
    )
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error || "Laadimine ebaõnnestus" }, { status: 502 })
    return NextResponse.json({ ok: true, suppliers: r.suppliers || [], buyer_vat_id: r.buyer_vat_id ?? null })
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
  if (!sessionHasRole(session, ["admin", "müük"]))
    return NextResponse.json({ ok: false, error: "Arve sisestus: ainult admin või müük" }, { status: 403 })

  let body: {
    order_id?: string
    supplier_slug?: string
    invoice_net_cents?: number
    invoice_shipping_cents?: number
    invoice_no?: string
  }
  try {
    body = (await req.json()) as typeof body
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  const orderId = String(body.order_id ?? "").trim()
  const supplierSlug = String(body.supplier_slug ?? "").trim()
  if (!orderId || !supplierSlug)
    return NextResponse.json({ ok: false, error: "order_id + supplier_slug nõutav" }, { status: 400 })
  if (supplierSlug === "_määramata")
    return NextResponse.json({ ok: false, error: "Määramata tarnija arvet ei saa sisestada" }, { status: 400 })
  const netCents = Number(body.invoice_net_cents)
  if (!Number.isInteger(netCents) || netCents < 0)
    return NextResponse.json({ ok: false, error: "Toodete neto peab olema ≥ 0" }, { status: 400 })
  const shipCents = body.invoice_shipping_cents == null ? 0 : Number(body.invoice_shipping_cents)
  if (!Number.isInteger(shipCents) || shipCents < 0)
    return NextResponse.json({ ok: false, error: "Tarne peab olema ≥ 0" }, { status: 400 })

  try {
    const r = await medusaAdminFetch<{ ok: boolean; apportion?: any; supplier?: any; error?: string }>(
      "/admin/xl-supplier-invoice",
      {
        method: "POST",
        body: {
          order_id: orderId,
          supplier_slug: supplierSlug,
          invoice_net_cents: netCents,
          invoice_shipping_cents: shipCents,
          invoice_no: body.invoice_no,
          invoice_by: session.email,
        },
      }
    )
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error || "Arve salvestus ebaõnnestus" }, { status: 502 })

    const net = (netCents / 100).toFixed(2)
    const ship = (shipCents / 100).toFixed(2)
    await logAction({
      session,
      channel: "api",
      action: "supplier_invoice.save",
      entityType: "order",
      entityId: orderId,
      detail: {
        supplier_slug: supplierSlug,
        invoice_no: body.invoice_no || null,
        invoice_net_cents: netCents,
        invoice_shipping_cents: shipCents,
        lines_updated: r.apportion?.lines_updated ?? null,
      },
      ip: clientIp(req),
      telegram: true,
      telegramText: `🧾 Tarnija arve: tellimus ${orderId} · ${supplierSlug} · tooted ${net}€ + tarne ${ship}€ (KM-ta)${
        body.invoice_no ? ` · arve ${body.invoice_no}` : ""
      } → ${r.apportion?.lines_updated ?? 0} rida ✓ arvelt (${session.email})`,
    })

    return NextResponse.json({ ok: true, apportion: r.apportion, supplier: r.supplier })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "save failed" }, { status: 502 })
  }
}
