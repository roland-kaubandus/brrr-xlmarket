/**
 * /xl-admin/tellimused/telli-tarnijalt — Moodul 1 "Telli tarnijalt".
 *
 * Makstud tellimused, mille read on veel TARNIJALT TELLIMATA, grupeeritud tarnija kaupa
 * (päeva-partii). Iga tellimuse juures kopeeritav kliendi tarneaadress (dropship → tarnija
 * saadab OTSE kliendile) + rea supplier_sku + kogus. "Märgi tellituks" + tarnija tellimuse-nr.
 *
 * Server-shell: layout gate'ib auth'i; klient pärib /api/admin/supplier-queue (roll
 * admin|ladu|müük). Tegevus (märgi tellituks) sama proxy POST.
 */
import Link from "next/link"
import { readAdminSession } from "@/lib/admin-session"
import TelliTarnijaltClient from "./TelliTarnijaltClient"

export const dynamic = "force-dynamic"
export const revalidate = 0

export default async function TelliTarnijaltPage() {
  await readAdminSession()
  return (
    <div className="p-6">
      <div className="mb-4">
        <Link href="/xl-admin/tellimused" className="text-sm text-[#0b7d79] hover:underline">
          ← Tellimused
        </Link>
        <h1 className="text-xl font-bold mt-2 mb-1">Telli tarnijalt</h1>
        <p className="text-sm text-slate-500">
          Makstud tellimused, mille read on veel tarnijalt tellimata — grupeeritud tarnija kaupa. Kopeeri
          tarneaadress ja SKU-d tarnija lehele, seejärel märgi tellituks.
        </p>
      </div>
      <TelliTarnijaltClient />
    </div>
  )
}
