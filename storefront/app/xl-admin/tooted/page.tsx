/**
 * Tooted — XL Admini toote-otsing + tarnija/hinna/marginaali vaade (B.4).
 *
 * Kõik rollid (ainult-lugemine sisemine tööriist). Otsing SKU / EAN / nime järgi.
 * Kuvab: tarnija, tarnija SKU (kopeeri-nupp), link tarnija tootelehele, müügihind,
 * ostuhind (kulu), marginaal + allikas-silt, laoseis. Andmed backend
 * `/admin/xl-product-lookup` kaudu (proxy → teenuskonto). Kliendile EI kuvata.
 */

import { readAdminSession } from "@/lib/admin-session"
import TootedClient from "./TootedClient"
import { getAdminLocale } from "@/lib/admin-locale"

export const dynamic = "force-dynamic"
export const revalidate = 0

export default async function TootedPage() {
  const session = await readAdminSession()
  const locale = await getAdminLocale()
  if (!session) {
    return (
      <div className="rounded-lg border border-amber-300 bg-amber-50 p-6 text-amber-900">
        <h1 className="text-lg font-bold mb-2">Tooted</h1>
        <p>Sisselogimine vajalik.</p>
      </div>
    )
  }

  return (
    <div>
      <h1 className="text-xl font-bold text-slate-900 mb-1">Tooted</h1>
      <p className="text-sm text-slate-500 mb-6">
        Otsi SKU, EAN-i või nime järgi. Kuvatakse tarnija, hinnad, marginaal ja laoseis —{" "}
        <strong>ainult sisekasutuseks</strong> (kliendile ei näidata).
      </p>
      <TootedClient locale={locale} />
    </div>
  )
}
