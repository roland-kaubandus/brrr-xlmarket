/**
 * /xl-admin/ladu/seis — Oma laoseis (Järk 2a): kogus + kaalutud keskmine soetushind.
 *
 * Loeb server-side backend /admin/xl-stock (teenuskonto). Tegevused (liikumine/undo/import)
 * käivad storefront-proxy /api/admin/xl-stock* (roll admin|ladu, logAction).
 */
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getTranslations, t } from "@/lib/i18n"
import { getAdminLocale } from "@/lib/admin-locale"
import LaduTabs from "../LaduTabs"
import SeisClient, { type StockListData } from "./SeisClient"

export const dynamic = "force-dynamic"
export const revalidate = 0

export default async function LaoseisPage() {
  const locale = await getAdminLocale()
  const dict = getTranslations(locale)
  let data: StockListData | null = null
  let error: string | null = null
  try {
    data = await medusaAdminFetch<StockListData>("/admin/xl-stock", { cache: "no-store" })
  } catch (err) {
    error = err instanceof Error ? err.message : String(err)
  }

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-2xl font-bold">{t(dict, "admin.laoseis.title")}</h1>
        <p className="text-sm text-[#64748B] mt-1">{t(dict, "admin.laoseis.subtitle")}</p>
      </div>

      <LaduTabs locale={locale} active="stock" />

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 mb-6 text-sm text-red-700">
          <strong>{t(dict, "admin.ladu.errorRead")}</strong> {error}
        </div>
      )}

      {data?.ok && <SeisClient initial={data} locale={locale} />}
    </div>
  )
}
