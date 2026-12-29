/**
 * /xl-admin/outlet/[return_id] — Outlet-kuulutuse looja vorm (Tarmo 2026-12-29).
 *
 * Tagastatud ühik (saatus=outlet, laos) → UUS Outlet-toode. Eeltäide backend'ist
 * (allikas-toode, algne hind, seisund). Admin: seisund + vaba hind (% eeltäide) + fotod
 * + puuduste-kirjeldus (kohustuslik kui kasutatud/defektiga). Partii: lisa veel return_id-sid.
 *
 * Lugemine server-side (medusaAdminFetch, teenuskonto); loomine /api/admin/outlet-listing proxy.
 */
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getAdminLocale } from "@/lib/admin-locale"
import Link from "next/link"
import OutletCreateClient, { type OutletPrefill } from "./OutletCreateClient"

export const dynamic = "force-dynamic"
export const revalidate = 0

export default async function OutletCreatePage({ params }: { params: Promise<{ return_id: string }> }) {
  const { return_id } = await params
  const locale = await getAdminLocale()
  let data: OutletPrefill | null = null
  let error: string | null = null
  try {
    data = await medusaAdminFetch<OutletPrefill>(`/admin/xl-outlet-listing?return_id=${encodeURIComponent(return_id)}`, {
      cache: "no-store",
    })
  } catch (err) {
    error = err instanceof Error ? err.message : String(err)
  }

  return (
    <div className="max-w-3xl">
      <div className="mb-4 flex items-center gap-3">
        <Link href="/xl-admin/ladu" className="text-sm text-[#0b7d79] hover:underline">
          ← Lao-järjekord
        </Link>
      </div>
      <h1 className="text-2xl font-bold mb-1">Outlet-kuulutuse looja</h1>
      <p className="text-sm text-[#64748B] mb-6">
        Tagastatud ühik → uus Outlet-toode. Hind on vaba; % on ainult soovitus-eeltäide.
      </p>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 mb-6 text-sm text-red-700">
          <strong>Eeltäite lugemine ebaõnnestus:</strong> {error}
        </div>
      )}

      {data?.ok && <OutletCreateClient returnId={return_id} prefill={data} locale={locale} />}
    </div>
  )
}
