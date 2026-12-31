/**
 * /xl-admin/ladu — RMA F2 lao-vaade: saatuse-järgi ootenimekirjad.
 *
 * Grupeerib dispositsiooniga-AGA-käitlemata tagastused saatuse järgi (restock/outlet/remont/
 * praak/tarnijale). Väärtus = HINNANGULINE cost_net (müügihinnast pöördteisendatud) — "≈".
 * >300 € grupp / >60 p ootel → visuaalne märge (sama lävi mis öine Telegram-hoiatus).
 *
 * Loeb server-side backend /admin/xl-warehouse-queue (teenuskonto). Tegevus (käideldud/undo)
 * käib storefront-proxy /api/admin/warehouse-queue (roll admin|ladu, logAction).
 */
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getTranslations, t } from "@/lib/i18n"
import { getAdminLocale } from "@/lib/admin-locale"
import LaduClient, { type WarehouseQueueData } from "./LaduClient"
import LaduTabs from "./LaduTabs"

export const dynamic = "force-dynamic"
export const revalidate = 0

export default async function LaduPage() {
  const locale = await getAdminLocale()
  const dict = getTranslations(locale)
  let data: WarehouseQueueData | null = null
  let error: string | null = null
  try {
    data = await medusaAdminFetch<WarehouseQueueData>("/admin/xl-warehouse-queue", { cache: "no-store" })
  } catch (err) {
    error = err instanceof Error ? err.message : String(err)
  }

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-2xl font-bold">{t(dict, "admin.ladu.title")}</h1>
        <p className="text-sm text-[#64748B] mt-1">{t(dict, "admin.ladu.subtitle")}</p>
      </div>

      <LaduTabs locale={locale} active="queue" />

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 mb-6 text-sm text-red-700">
          <strong>{t(dict, "admin.ladu.errorRead")}</strong> {error}
          <p className="mt-2 text-xs">{t(dict, "admin.ladu.errorHint")}</p>
        </div>
      )}

      {data?.ok && <LaduClient data={data} locale={locale} />}
    </div>
  )
}
