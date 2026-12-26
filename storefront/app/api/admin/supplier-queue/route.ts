/**
 * /api/admin/supplier-queue — Moodul 1 "Telli tarnijalt".
 *
 * GET  → { ok, suppliers: [{ slug, name, order_count, line_count, orders: [{
 *            order_id, display_id, email, created_at, currency_code, address, lines }] }], generated_at }
 *   Koondab MAKSTUD (payment_status='captured') tellimused, mille ANTUD TARNIJA read ei ole
 *   veel tarnijalt tellitud (xl_supplier_order märge puudub). Read grupeeritud tarnija järgi
 *   (getSupplierInfo SSoT, bränd-agnostiline). Iga tellimuse juures kopeeritav tarneaadress
 *   (dropship → tarnija saadab OTSE kliendile) + rea supplier_sku + kogus.
 *
 * POST { order_id, supplier_slug, supplier_order_no?, note? } → "Märgi tellituks".
 *   Kirjutab xl_supplier_order (backend). Logitakse + Telegram. ROLL: admin | ladu | müük.
 *
 * Tarnija-agnostiline (HARD #5): VEVOR = esimene tarnija, mitte ainus.
 */
import { NextRequest, NextResponse } from "next/server"
import { readAdminSession, sessionHasRole } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getMissingAdminEnv } from "@/lib/admin-env"
import { logAction } from "@/lib/admin-actions"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const ORDER_FIELDS =
  "id,display_id,email,created_at,payment_status,fulfillment_status,currency_code," +
  "*items," +
  "shipping_address.first_name,shipping_address.last_name,shipping_address.company," +
  "shipping_address.address_1,shipping_address.address_2,shipping_address.city," +
  "shipping_address.postal_code,shipping_address.province,shipping_address.country_code,shipping_address.phone,metadata"

function clientIp(req: NextRequest): string | null {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || null
}

type EnrichRow = {
  supplier?: { slug?: string | null; name?: string | null }
  supplier_sku?: string | null
  supplier_url?: string | null
  title_et?: string | null
  title_en_clean?: string | null
  ean?: string | null
}

function formatAddress(a: any): string {
  if (!a) return ""
  const name = [a.first_name, a.last_name].filter(Boolean).join(" ")
  const street = [a.address_1, a.address_2].filter(Boolean).join(", ")
  const cityLine = [a.postal_code, a.city].filter(Boolean).join(" ")
  const region = [cityLine, a.province].filter(Boolean).join(", ")
  const parts = [name, a.company, street, region, (a.country_code || "").toUpperCase()].filter(Boolean)
  const addr = parts.join("\n")
  return a.phone ? `${addr}\nTel: ${a.phone}` : addr
}

export async function GET(): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length)
    return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })

  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "ladu", "müük"]))
    return NextResponse.json({ ok: false, error: "Puudub õigus" }, { status: 403 })

  try {
    // 1) Makstud tellimused (uusimad eespool).
    const data = await medusaAdminFetch<{ orders: any[] }>(
      `/admin/orders?limit=100&offset=0&order=-created_at&fields=${encodeURIComponent(ORDER_FIELDS)}`,
      { method: "GET" }
    )
    const paid = (data.orders || []).filter((o) => o.payment_status === "captured")

    if (!paid.length) {
      return NextResponse.json({ ok: true, suppliers: [], generated_at: new Date().toISOString() })
    }

    // 2) Rikasta variant → tarnija (SSoT getSupplierInfo backendis).
    const variantIds = [
      ...new Set(
        paid.flatMap((o) => (o.items || []).map((i: any) => i.variant_id).filter(Boolean))
      ),
    ] as string[]
    let enrich: Record<string, EnrichRow> = {}
    try {
      const e = await medusaAdminFetch<{ enrich: Record<string, EnrichRow> }>("/admin/xl-order-enrich", {
        method: "POST",
        body: { variant_ids: variantIds },
      })
      enrich = e.enrich || {}
    } catch {
      /* rikastus teadmata → read lähevad "_määramata" alla (nähtavus, HARD #6) */
    }

    // 3) Olemasolevad "tellitud" märked.
    const orderIds = paid.map((o) => o.id)
    const qs = orderIds.map((id) => `order_ids[]=${encodeURIComponent(id)}`).join("&")
    let markers: Record<string, any> = {}
    try {
      const m = await medusaAdminFetch<{ rows: Record<string, any> }>(`/admin/xl-supplier-order?${qs}`, {
        method: "GET",
      })
      markers = m.rows || {}
    } catch {
      /* märke-tabel teadmata → kõik näivad tellimata (fail-safe) */
    }

    // 4) Grupeeri: supplier → orders → lines. Ainult (order, supplier), mille kohta märge PUUDUB.
    type Line = {
      title: string
      quantity: number
      supplier_sku: string | null
      supplier_url: string | null
      ean: string | null
    }
    type OrderGroup = {
      order_id: string
      display_id: number
      email: string
      created_at: string
      currency_code: string
      address: string
      lines: Line[]
    }
    const suppliersMap = new Map<string, { slug: string; name: string; orders: Map<string, OrderGroup> }>()

    for (const o of paid) {
      for (const it of o.items || []) {
        const er = (it.variant_id && enrich[it.variant_id]) || {}
        const slug = er.supplier?.slug || "_määramata"
        const name = er.supplier?.name || "Määramata tarnija"
        // juba tellitud? → jäta vahele
        if (markers[`${o.id}:${slug}`]) continue

        if (!suppliersMap.has(slug)) suppliersMap.set(slug, { slug, name, orders: new Map() })
        const sup = suppliersMap.get(slug)!
        if (!sup.orders.has(o.id)) {
          sup.orders.set(o.id, {
            order_id: o.id,
            display_id: o.display_id,
            email: o.email,
            created_at: o.created_at,
            currency_code: o.currency_code,
            address: formatAddress(o.shipping_address),
            lines: [],
          })
        }
        sup.orders.get(o.id)!.lines.push({
          title: er.title_et || er.title_en_clean || it.title || "(nimi puudub)",
          quantity: Number(it.quantity) || 0,
          supplier_sku: er.supplier_sku || null,
          supplier_url: er.supplier_url || null,
          ean: er.ean || null,
        })
      }
    }

    const suppliers = [...suppliersMap.values()]
      .map((s) => {
        const orders = [...s.orders.values()].sort(
          (a, b) => +new Date(b.created_at) - +new Date(a.created_at)
        )
        return {
          slug: s.slug,
          name: s.name,
          order_count: orders.length,
          line_count: orders.reduce((n, o) => n + o.lines.length, 0),
          orders,
        }
      })
      .filter((s) => s.order_count > 0)
      // määramata viimasena, muidu tähestik
      .sort((a, b) =>
        a.slug === "_määramata" ? 1 : b.slug === "_määramata" ? -1 : a.name.localeCompare(b.name, "et")
      )

    return NextResponse.json({ ok: true, suppliers, generated_at: new Date().toISOString() })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "queue failed" },
      { status: 502 }
    )
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length)
    return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })

  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "ladu", "müük"]))
    return NextResponse.json({ ok: false, error: "Märkimine: ainult admin, ladu või müük" }, { status: 403 })

  let body: { order_id?: string; supplier_slug?: string; supplier_order_no?: string; note?: string }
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
    return NextResponse.json(
      { ok: false, error: "Määramata tarnija ridu ei saa tellituks märkida — määra tarnija esmalt" },
      { status: 400 }
    )

  try {
    const r = await medusaAdminFetch<{ ok: boolean; row?: any; error?: string }>("/admin/xl-supplier-order", {
      method: "POST",
      body: {
        order_id: orderId,
        supplier_slug: supplierSlug,
        supplier_order_no: body.supplier_order_no,
        note: body.note,
        ordered_by: session.email,
      },
    })
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error || "Märkimine ebaõnnestus" }, { status: 502 })

    await logAction({
      session,
      channel: "api",
      action: "supplier_order.mark",
      entityType: "order",
      entityId: orderId,
      detail: { supplier_slug: supplierSlug, supplier_order_no: body.supplier_order_no || null },
      ip: clientIp(req),
      telegram: true,
      telegramText: `🛒 Tarnijalt tellitud: tellimus ${orderId} · ${supplierSlug}${
        body.supplier_order_no ? ` (nr ${body.supplier_order_no})` : ""
      } (${session.email})`,
    })

    return NextResponse.json({ ok: true, row: r.row })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "mark failed" },
      { status: 502 }
    )
  }
}
