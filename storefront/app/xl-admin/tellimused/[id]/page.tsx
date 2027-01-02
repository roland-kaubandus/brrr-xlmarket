/**
 * Tellimuse DETAIL (B.6 samm 2) — server-komponent.
 *
 * Toob tellimuse + tarnija/SKU/kulu/marginaal rikastuse (xl-order-enrich) + tagastused
 * (Medusa native) + ülevaatuse-linnukesed (xl-return-review), annab kliendile
 * (OrderDetailClient) dispatch + vastab/seisukord nupud. Rikastus ei blokeeri renderdust.
 */
import Link from "next/link"
import { notFound } from "next/navigation"
import { readAdminSession } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import OrderDetailClient from "@/components/admin/OrderDetailClient"
import { getAdminLocale } from "@/lib/admin-locale"

export const dynamic = "force-dynamic"
export const revalidate = 0

// Medusa v2: items.quantity + summad on DEKOREERITUD väljad (versiooni-join order_item'ist).
// Eksplitsiitne `items.quantity` EI käivita dekoreerimist → quantity=undefined → read-summad 0,
// kogus-veerg tühi, tagastusvormis "(tellitud )" tühi. `*items`/`*shipping_methods` wildcard
// käivitab täis-dekoreerimise (versiooni-join + arvutatud summad). Vt route.ts sama fix (9f63eaa0).
const DETAIL_FIELDS =
  "id,display_id,email,status,payment_status,fulfillment_status,currency_code,created_at," +
  "total,item_total,shipping_total,tax_total,metadata," +
  "*items," +
  "fulfillments.id,fulfillments.packed_at,fulfillments.shipped_at,fulfillments.delivered_at,fulfillments.canceled_at," +
  "*shipping_methods," +
  "shipping_address.first_name,shipping_address.last_name,shipping_address.address_1,shipping_address.city,shipping_address.postal_code,shipping_address.country_code,shipping_address.phone"

const RETURN_FIELDS =
  "id,display_id,status,order_id,received_at,refund_amount,created_at," +
  "items.id,items.item_id,items.quantity,items.received_quantity,items.damaged_quantity,items.item.title"

export default async function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const session = await readAdminSession()
  const role = session?.role || "müük"
  const locale = await getAdminLocale()

  let order: any = null
  try {
    const r = await medusaAdminFetch<{ order: any }>(
      `/admin/orders/${encodeURIComponent(id)}?fields=${encodeURIComponent(DETAIL_FIELDS)}`,
      { method: "GET" }
    )
    order = r.order
  } catch {
    order = null
  }
  if (!order) notFound()

  const variantIds = [
    ...new Set((order.items || []).map((i: any) => i.variant_id).filter(Boolean)),
  ] as string[]

  let enrich: Record<string, any> = {}
  let orderMargin: any = null
  try {
    const e = await medusaAdminFetch<{ enrich: Record<string, any>; order: any }>("/admin/xl-order-enrich", {
      method: "POST",
      body: { variant_ids: variantIds, order_id: id },
    })
    enrich = e.enrich || {}
    orderMargin = e.order || null
  } catch {
    /* rikastus teadmata */
  }

  let returns: any[] = []
  try {
    const r = await medusaAdminFetch<{ returns: any[] }>(
      `/admin/returns?limit=50&order=-created_at&order_id[]=${encodeURIComponent(id)}&fields=${encodeURIComponent(RETURN_FIELDS)}`,
      { method: "GET" }
    )
    returns = (r.returns || []).filter((x) => x.order_id === id)
  } catch {
    /* tagastused teadmata */
  }

  let failedRefunds: { id: string; displayId: number | null; amountCents: number; createdAt: string }[] = []
  try {
    const fr = await medusaAdminFetch<{ failed: typeof failedRefunds }>(
      `/admin/xl-refund-resolve?order_id=${encodeURIComponent(id)}`,
      { method: "GET" }
    )
    failedRefunds = fr.failed || []
  } catch {
    /* refund-seis teadmata */
  }

  let reviews: Record<string, any> = {}
  let reasons: Record<string, any> = {}
  let photoCount = 0
  try {
    const rv = await medusaAdminFetch<{
      reviews: Record<string, any>
      reasons?: Record<string, any>
      photo_counts?: Record<string, number>
    }>(`/admin/xl-return-review?order_id=${encodeURIComponent(id)}`, { method: "GET" })
    reviews = rv.reviews || {}
    reasons = rv.reasons || {}
    photoCount = Object.values(rv.photo_counts || {}).reduce((a, b) => a + (Number(b) || 0), 0)
  } catch {
    /* linnukesed/põhjused teadmata */
  }

  return (
    <div className="p-6">
      <div className="mb-4">
        <Link href="/xl-admin/tellimused" className="text-sm text-[#0b7d79] hover:underline">
          ← Tellimused
        </Link>
      </div>
      <OrderDetailClient
        order={order}
        enrich={enrich}
        orderMargin={orderMargin}
        returns={returns}
        reviews={reviews}
        reasons={reasons}
        photoCount={photoCount}
        failedRefunds={failedRefunds}
        role={role}
        locale={locale}
      />
    </div>
  )
}
