/**
 * /admin-konto — AVALIK parooli-seadmise leht (B.5 kutse-voog).
 *
 * VÄLJASPOOL /xl-admin gate'i (see on sisselogimata kasutajale). Kaitse = token lingis.
 * noindex (ei lähe otsingusse). Token loetakse ?token=... query-st, edastatakse kliendile.
 */

import type { Metadata } from "next"
import SetPasswordClient from "./SetPasswordClient"

export const metadata: Metadata = {
  title: "Konto aktiveerimine — XL Admin",
  robots: { index: false, follow: false },
}
export const dynamic = "force-dynamic"

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>
}) {
  const { token } = await searchParams
  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <h1 className="text-xl font-semibold text-slate-900 mb-4 text-center">XL Admin — konto</h1>
        <SetPasswordClient token={token ?? ""} />
      </div>
    </main>
  )
}
