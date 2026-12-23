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
import LaduClient, { type WarehouseQueueData } from "./LaduClient"

export const dynamic = "force-dynamic"
export const revalidate = 0

export default async function LaduPage() {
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
        <h1 className="text-2xl font-bold">Ladu — tagastuste ootenimekirjad</h1>
        <p className="text-sm text-[#64748B] mt-1">
          Vastuvõetud tagastused saatuse järgi, mis ootavad käitlemist. Väärtus ≈ hinnanguline
          meie kulu (cost_net, müügihinnast tuletatud). &gt;300&nbsp;€ grupp või &gt;60&nbsp;p
          ootel → märgitud (sama lävi mis öine Telegram-hoiatus).
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 mb-6 text-sm text-red-700">
          <strong>Ei saanud lao-järjekorda lugeda:</strong> {error}
          <p className="mt-2 text-xs">Kontrolli backend-ühendust + et migratsioon 022 on rakendatud.</p>
        </div>
      )}

      {data?.ok && <LaduClient data={data} />}
    </div>
  )
}
