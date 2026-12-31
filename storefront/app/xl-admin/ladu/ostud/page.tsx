/**
 * /xl-admin/ladu/ostud — Ostutellimused (Järk 2b): tarnijalt tellimine → vastuvõtt (kaalutud keskmine).
 *
 * Loeb server-side backend /admin/xl-purchase-order (teenuskonto). Tegevused (loo/telli/võta vastu)
 * käivad storefront-proxy /api/admin/xl-purchase-order* (roll admin|ladu, logAction).
 */
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getTranslations, t } from "@/lib/i18n"
import { getAdminLocale } from "@/lib/admin-locale"
import LaduTabs from "../LaduTabs"
import OstudClient, { type PoListData } from "./OstudClient"

export const dynamic = "force-dynamic"
export const revalidate = 0

export default async function OstutellimusedPage() {
  const locale = await getAdminLocale()
  const dict = getTranslations(locale)
  let data: PoListData | null = null
  let error: string | null = null
  try {
    data = await medusaAdminFetch<PoListData>("/admin/xl-purchase-order", { cache: "no-store" })
  } catch (err) {
    error = err instanceof Error ? err.message : String(err)
  }

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-2xl font-bold">{t(dict, "admin.ostutellimused.title")}</h1>
        <p className="text-sm text-[#64748B] mt-1">{t(dict, "admin.ostutellimused.subtitle")}</p>
      </div>

      <LaduTabs locale={locale} active="purchase" />

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 mb-6 text-sm text-red-700">
          <strong>{t(dict, "admin.ostutellimused.errorRead")}</strong> {error}
        </div>
      )}

      {data?.ok && <OstudClient initial={data} locale={locale} />}
    </div>
  )
}
