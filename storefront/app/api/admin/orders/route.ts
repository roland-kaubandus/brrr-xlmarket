/**
 * /api/admin/orders — storefront proxy → Medusa (B.6 samm 2: tellimuste vaade).
 *
 * GET            → tellimuste LOEND (kerge: #, klient, summa, makse/väljastus/tagastus-staatus)
 * GET ?id=<oid>  → tellimuse DETAIL: read + tarnija/SKU/kulu/marginaal rikastus (xl-order-enrich)
 *                  + tagastused (Medusa native) + ülevaatuse-linnukesed (xl-return-review)
 *
 * Auth: readAdminSession (iga admin-roll näeb — loend/detail on LUGEMINE). Mutatsioonid
 * (dispatch / receive / return-review) on eraldi route'id rolli-väravaga.
 */
import { NextRequest, NextResponse } from "next/server"
import { readAdminSession } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getMissingAdminEnv } from "@/lib/admin-env"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const LIST_FIELDS =
  "id,display_id,email,status,payment_status,fulfillment_status,currency_code,created_at,total"
// MÄRKUS (fix 2026-12-20): order item quantity + rea-/tellimuse-summad on Medusa v2
// DEKOREERITUD väljad — quantity elab versioonitud `order_item`-is, MITTE `order_line_item`
// veerus. Eksplitsiitne "items.quantity" EI käivita versiooni-dekoratsiooni → quantity=undefined,
// item_total=0, total=ainult tarne (499). Wildcard "*items" + "*shipping_methods" käivitab
// täis-dekoratsiooni (versiooni-join + arvutatud summad) → õiged summad. (algusest katki, abd33c00)
const DETAIL_FIELDS =
  "id,display_id,email,status,payment_status,fulfillment_status,currency_code,created_at," +
  "total,item_total,shipping_total,tax_total,subtotal," +
  "*items," +
  "*shipping_methods," +
  "fulfillments.id,fulfillments.packed_at,fulfillments.shipped_at,fulfillments.delivered_at,fulfillments.canceled_at," +
  "shipping_address.first_name,shipping_address.last_name,shipping_address.address_1,shipping_address.city,shipping_address.postal_code,shipping_address.country_code,shipping_address.phone"

const RETURN_FIELDS =
  "id,display_id,status,order_id,received_at,refund_amount,created_at,items.id,items.quantity,items.received_quantity,items.damaged_quantity"

export async function GET(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) {
    return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })
  }
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })

  const id = req.nextUrl.searchParams.get("id")

  try {
    // ---- DETAIL ----
    if (id) {
      const { order } = await medusaAdminFetch<{ order: any }>(
        `/admin/orders/${encodeURIComponent(id)}?fields=${encodeURIComponent(DETAIL_FIELDS)}`,
        { method: "GET" }
      )
      if (!order) return NextResponse.json({ ok: false, error: "Tellimust ei leitud" }, { status: 404 })

      const variantIds = [
        ...new Set((order.items || []).map((i: any) => i.variant_id).filter(Boolean)),
      ] as string[]

      // Rikastus (tarnija/kulu/marginaal) — ei blokeeri detaili, kui kukub.
      // order_id kaasas → snapshot-overlay + tellimuse-tasandi tarnekulu/marginaal plokk.
      let enrich: Record<string, any> = {}
      let orderMargin: any = null
      try {
        const e = await medusaAdminFetch<{ ok: boolean; enrich: Record<string, any>; order?: any }>(
          "/admin/xl-order-enrich",
          { method: "POST", body: { variant_ids: variantIds, order_id: id } }
        )
        enrich = e.enrich || {}
        orderMargin = e.order || null
      } catch {
        /* rikastus teadmata → tühi, detail renderdub ikka */
      }

      // Tagastused selle tellimuse kohta (Medusa native).
      let returns: any[] = []
      try {
        const r = await medusaAdminFetch<{ returns: any[] }>(
          `/admin/returns?limit=50&order=-created_at&order_id[]=${encodeURIComponent(id)}&fields=${encodeURIComponent(RETURN_FIELDS)}`,
          { method: "GET" }
        )
        returns = (r.returns || []).filter((x) => x.order_id === id)
      } catch {
        /* tagastuste loend teadmata */
      }

      // Ülevaatuse-linnukesed (meie tabel).
      let reviews: Record<string, any> = {}
      try {
        const rv = await medusaAdminFetch<{ ok: boolean; reviews: Record<string, any> }>(
          `/admin/xl-return-review?order_id=${encodeURIComponent(id)}`,
          { method: "GET" }
        )
        reviews = rv.reviews || {}
      } catch {
        /* linnukesed teadmata */
      }

      return NextResponse.json({ ok: true, order, enrich, orderMargin, returns, reviews, role: session.role })
    }

    // ---- LOEND ----
    const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get("limit")) || 50))
    const offset = Math.max(0, Number(req.nextUrl.searchParams.get("offset")) || 0)
    const data = await medusaAdminFetch<{ orders: any[]; count: number }>(
      `/admin/orders?limit=${limit}&offset=${offset}&order=-created_at&fields=${encodeURIComponent(LIST_FIELDS)}`,
      { method: "GET" }
    )
    return NextResponse.json({ ok: true, orders: data.orders || [], count: data.count || 0, role: session.role })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "proxy failed" },
      { status: 502 }
    )
  }
}
