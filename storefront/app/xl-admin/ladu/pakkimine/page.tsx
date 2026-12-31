/**
 * /xl-admin/ladu/pakkimine — Järk 2d: OMA-LAO PAKKIMISNIMEKIRI (pick list).
 *
 * Loeb server-side backend /admin/xl-warehouse-pick (teenuskonto): tellimused, mille tooteid
 * müüdi oma laost (2c 'sale' pearaamat) ja mis ootavad väljastust. Pakkija märgib oma read
 * väljastatuks → storefront-proxy /api/admin/orders/dispatch { order_id, items } (roll admin|ladu,
 * logAction). Fulfillment emiteerib order.fulfillment_created → order-shipped.ts saatmiskinnitus.
 */
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getTranslations, t } from "@/lib/i18n"
import { getAdminLocale } from "@/lib/admin-locale"
import LaduTabs from "../LaduTabs"
import PakkimineClient, { type PickListData } from "./PakkimineClient"

export const dynamic = "force-dynamic"
export const revalidate = 0

export default async function PakkiminePage() {
  const locale = await getAdminLocale()
  const dict = getTranslations(locale)
  let data: PickListData | null = null
  let error: string | null = null
  try {
    data = await medusaAdminFetch<PickListData>("/admin/xl-warehouse-pick", { cache: "no-store" })
  } catch (err) {
    error = err instanceof Error ? err.message : String(err)
  }

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-2xl font-bold">{t(dict, "admin.pakkimine.title")}</h1>
        <p className="text-sm text-[#64748B] mt-1">{t(dict, "admin.pakkimine.subtitle")}</p>
      </div>

      <LaduTabs locale={locale} active="pick" />

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 mb-6 text-sm text-red-700">
          <strong>{t(dict, "admin.pakkimine.errorRead")}</strong> {error}
          <p className="mt-2 text-xs">{t(dict, "admin.pakkimine.errorHint")}</p>
        </div>
      )}

      {data?.ok && <PakkimineClient initial={data} locale={locale} />}
    </div>
  )
}
