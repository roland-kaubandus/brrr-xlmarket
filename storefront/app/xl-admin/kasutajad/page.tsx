/**
 * Kasutajad + rollid — XL Admini päris-kasutajate haldus (B.5, AINULT admin-roll).
 *
 * Server-component: layout gate'ib auth'i; SEE leht gate'ib ROLLI (ainult admin).
 * Loeb loendi backend `/admin/xl-users` (medusaAdminFetch). Mutatsioonid (loo/muuda/
 * deaktiveeri) → KasutajadClient (fetch /api/admin/xl-users → proxy logib + rolli-värav).
 *
 * ROLLID: admin (kõik) · ladu (väljastus, tagastuse-vastuvõtt) · müük (tellimused, kliendid, RMA).
 */

import { readAdminSession } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import KasutajadClient, { type XlUser } from "./KasutajadClient"

export const dynamic = "force-dynamic"
export const revalidate = 0

export default async function KasutajadPage() {
  const session = await readAdminSession()
  if (!session || session.role !== "admin") {
    return (
      <div className="rounded-lg border border-amber-300 bg-amber-50 p-6 text-amber-900">
        <h1 className="text-lg font-bold mb-2">Kasutajate haldus</h1>
        <p>Ainult <strong>admin</strong>-rolliga kasutaja saab kasutajaid ja rolle hallata.</p>
      </div>
    )
  }

  let users: XlUser[] = []
  let loadError: string | null = null
  try {
    const data = await medusaAdminFetch<{ ok: boolean; users?: XlUser[]; error?: string }>("/admin/xl-users", {
      method: "GET",
    })
    if (data.ok && data.users) users = data.users
    else loadError = data.error ?? "Loend ei laadinud"
  } catch (e) {
    loadError = e instanceof Error ? e.message : "Loend ei laadinud"
  }

  return (
    <div>
      <h1 className="text-xl font-bold text-slate-900 mb-1">Kasutajad ja rollid</h1>
      <p className="text-sm text-slate-500 mb-6">
        admin = kõik · ladu = väljastus + tagastuse-vastuvõtt · müük = tellimused + kliendid + RMA.
        Iga muudatus logitakse.
      </p>
      {loadError ? (
        <div className="rounded-lg border border-red-300 bg-red-50 p-4 text-red-800 text-sm mb-4">
          Viga loendi laadimisel: {loadError}
        </div>
      ) : null}
      <KasutajadClient initialUsers={users} currentEmail={session.email} />
    </div>
  )
}
