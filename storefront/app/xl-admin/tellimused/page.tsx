/**
 * Tellimused — XL Admini tellimuste LOEND (B.6 samm 2).
 *
 * Server-component: layout gate'ib auth'i. Iga admin-roll näeb (lugemine). Loeb loendi
 * backend `/admin/orders` (medusaAdminFetch). Rida → detail-leht (/xl-admin/tellimused/[id]),
 * kus tarnija/SKU/kulu/marginaal + dispatch + tagastuse-linnukesed.
 */
import Link from "next/link"
import { readAdminSession } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { formatPrice } from "@/lib/medusa"
import { paymentLabel, fulfillmentLabel, StatusPill } from "@/components/admin/order-status"
import { adminDate } from "@/lib/admin-format"

export const dynamic = "force-dynamic"
export const revalidate = 0

const LIST_FIELDS =
  "id,display_id,email,status,payment_status,fulfillment_status,currency_code,created_at,total"

type OrderRow = {
  id: string
  display_id: number
  email: string
  payment_status: string
  fulfillment_status: string
  currency_code: string
  created_at: string
  total: number
}

export default async function TellimusedPage() {
  await readAdminSession()
  let orders: OrderRow[] = []
  let count = 0
  let loadError: string | null = null
  try {
    const data = await medusaAdminFetch<{ orders: OrderRow[]; count: number }>(
      `/admin/orders?limit=50&offset=0&order=-created_at&fields=${encodeURIComponent(LIST_FIELDS)}`,
      { method: "GET" }
    )
    orders = data.orders || []
    count = data.count || 0
  } catch (e) {
    loadError = e instanceof Error ? e.message : "Laadimine ebaõnnestus"
  }

  return (
    <div className="p-6">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">Tellimused</h1>
        <Link
          href="/xl-admin/tellimused/telli-tarnijalt"
          className="rounded bg-[#0b7d79] px-3 py-1.5 text-sm font-medium text-white hover:bg-[#096360]"
        >
          🛒 Telli tarnijalt
        </Link>
      </div>
      <p className="text-sm text-slate-500 mb-4">
        {count} tellimust · uusimad eespool. Ava tellimus tarnija/SKU/kulu/marginaali, väljastuse ja tagastuse jaoks.
      </p>

      {loadError ? (
        <div className="rounded border border-red-300 bg-red-50 p-4 text-red-800 text-sm">
          Tellimuste laadimine ebaõnnestus: {loadError}
        </div>
      ) : orders.length === 0 ? (
        <div className="rounded border border-slate-200 bg-white p-6 text-slate-500 text-sm">Tellimusi pole.</div>
      ) : (
        <div className="overflow-x-auto rounded border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-600">
              <tr>
                <th className="px-3 py-2 font-semibold">Tellimus</th>
                <th className="px-3 py-2 font-semibold">Kuupäev</th>
                <th className="px-3 py-2 font-semibold">Klient</th>
                <th className="px-3 py-2 font-semibold text-right">Summa</th>
                <th className="px-3 py-2 font-semibold">Makse</th>
                <th className="px-3 py-2 font-semibold">Väljastus</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="px-3 py-2 font-semibold">#{o.display_id}</td>
                  <td className="px-3 py-2 text-slate-600 tabular-nums">
                    {adminDate(o.created_at)}
                  </td>
                  <td className="px-3 py-2 text-slate-700">{o.email}</td>
                  <td className="px-3 py-2 text-right tabular-nums font-medium">
                    {formatPrice(o.total, (o.currency_code || "EUR").toUpperCase(), "et")}
                  </td>
                  <td className="px-3 py-2">
                    <StatusPill {...paymentLabel(o.payment_status)} />
                  </td>
                  <td className="px-3 py-2">
                    <StatusPill {...fulfillmentLabel(o.fulfillment_status)} />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Link
                      href={`/xl-admin/tellimused/${o.id}`}
                      className="text-[#0b7d79] hover:underline font-medium"
                    >
                      Ava →
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
