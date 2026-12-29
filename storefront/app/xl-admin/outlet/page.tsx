/**
 * /xl-admin/outlet — Outlet-kuulutuste ülevaade + massihind (Tarmo 2026-12-29).
 *
 * Loetleb aktiivsed Outlet-kuulutused; vali mitu → määra fikseeritud hind VÕI −X% korraga.
 * Loomine käib lao-järjekorrast (/xl-admin/ladu → "Loo Outlet-kuulutus").
 */
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getAdminLocale } from "@/lib/admin-locale"
import Link from "next/link"
import OutletListClient, { type OutletListing } from "./OutletListClient"

export const dynamic = "force-dynamic"
export const revalidate = 0

export default async function OutletListPage() {
  const locale = await getAdminLocale()
  let listings: OutletListing[] = []
  let error: string | null = null
  try {
    const data = await medusaAdminFetch<{ ok: boolean; listings: OutletListing[] }>(
      "/admin/xl-outlet-listing?all=1",
      { cache: "no-store" },
    )
    listings = data?.listings || []
  } catch (err) {
    error = err instanceof Error ? err.message : String(err)
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">Outlet-kuulutused</h1>
        <Link href="/xl-admin/ladu" className="ml-auto text-sm text-[#0b7d79] hover:underline">
          Lao-järjekord (loo uus) →
        </Link>
      </div>
      <p className="text-sm text-[#64748B] mb-6">
        Aktiivsed Outlet-kuulutused. Vali mitu → määra massihind (fikseeritud või −X%). Müüdud kuulutusi ei saa muuta.
      </p>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 mb-6 text-sm text-red-700">
          <strong>Lugemine ebaõnnestus:</strong> {error}
        </div>
      )}

      <OutletListClient listings={listings} locale={locale} />
    </div>
  )
}
