"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { DISPOSITIONS, dispositionLabel, outletConditionLabel } from "@/lib/return-taxonomy"
import { getProductTitle } from "@/lib/meilisearch"
import type { Locale } from "@/lib/i18n"

export interface QueueItem {
  return_id: string
  order_id: string
  return_display_id: number | null
  order_display_id: number | null
  product_title: string
  title_et: string | null
  title_en_clean: string | null
  sku: string | null
  quantity: number
  disposition_condition: string | null
  disposition_detail: string | null
  disposition_at: string | null
  disposition_by: string | null
  received_at: string | null
  note: string | null
  age_days: number | null
  gross_cents: number
  unit_cost_net_cents: number
  line_cost_net_cents: number
}
export interface QueueGroup {
  items: QueueItem[]
  count: number
  qty: number
  cost_net_cents: number
}
export interface WarehouseQueueData {
  ok: boolean
  groups: Record<string, QueueGroup>
  totals: { count: number; cost_net_cents: number }
  thresholds: { eur: number; days: number }
  value_basis: string
}

function eur(cents: number): string {
  return (cents / 100).toLocaleString("et-EE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €"
}

// Kaardi-värv saatuse järgi (visuaalne eristus, mitte semantiline hoiatus).
const DISP_ACCENT: Record<string, string> = {
  restock: "border-emerald-200 bg-emerald-50",
  outlet: "border-sky-200 bg-sky-50",
  remont: "border-amber-200 bg-amber-50",
  praak: "border-rose-200 bg-rose-50",
  tarnijale: "border-violet-200 bg-violet-50",
}

export default function LaduClient({ data, locale }: { data: WarehouseQueueData; locale: Locale }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  // Käideldud read jäävad hallituna nähtavale (undo, HARD RULE #6), kuni "Värskenda" loendi uuendab.
  const [doneIds, setDoneIds] = useState<Set<string>>(new Set())
  const thrCents = (data.thresholds?.eur ?? 300) * 100
  const thrDays = data.thresholds?.days ?? 60

  async function setDone(returnId: string, done: boolean) {
    setBusy(returnId)
    setErr(null)
    try {
      const r = await fetch("/api/admin/warehouse-queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ return_id: returnId, done }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.ok) throw new Error(j.error || `Viga (${r.status})`)
      setDoneIds((prev) => {
        const next = new Set(prev)
        if (done) next.add(returnId)
        else next.delete(returnId)
        return next
      })
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Tegevus ebaõnnestus")
    } finally {
      setBusy(null)
    }
  }

  // Järjekord SSoT-ist (restock esimesena); kuva ka tühjad grupid lühikese "0 ootel" reaga? Ei — peida tühjad.
  const order = DISPOSITIONS.map((d) => d.code)

  return (
    <div>
      {/* Kokkuvõte-riba */}
      <div className="flex flex-wrap items-center gap-4 rounded-lg border border-slate-200 bg-white p-4 mb-6 text-sm">
        <span className="font-semibold">
          Kokku ootel: {data.totals.count} rida · ≈ {eur(data.totals.cost_net_cents)}
        </span>
        <span className="text-xs text-slate-500">
          Läved: &gt;{data.thresholds?.eur ?? 300}&nbsp;€ grupp · &gt;{thrDays}&nbsp;p ootel
        </span>
        <button
          onClick={() => router.refresh()}
          className="ml-auto shrink-0 rounded-md border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          ↻ Värskenda
        </button>
      </div>

      {err && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 mb-4 text-sm text-red-700">{err}</div>
      )}

      {data.totals.count === 0 && (
        <div className="rounded-lg bg-slate-50 border border-slate-200 p-8 text-center text-slate-600">
          Ükski tagastus ei oota käitlemist. 🎉
        </div>
      )}

      <div className="space-y-6">
        {order.map((code) => {
          const g = data.groups[code]
          if (!g || g.count === 0) return null
          const groupOverValue = g.cost_net_cents >= thrCents
          const accent = DISP_ACCENT[code] || "border-slate-200 bg-slate-50"
          return (
            <section key={code} className={`rounded-xl border ${accent} p-4`}>
              <header className="flex flex-wrap items-center gap-3 mb-3">
                <h2 className="text-lg font-bold">{dispositionLabel(code, "et")}</h2>
                <span className="text-sm text-slate-600">
                  {g.count} rida · {g.qty} tk · ≈ {eur(g.cost_net_cents)}
                </span>
                {groupOverValue && (
                  <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white">
                    ⚠ &gt;{data.thresholds?.eur ?? 300} €
                  </span>
                )}
              </header>

              {/* Restock-märge: "Valmis" märkimine lisab kauba OMA laoseisu (müüki tagasi). */}
              {code === "restock" && (
                <p className="mb-3 rounded-md bg-white/70 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
                  📦 «Valmis» märkimine lisab kauba <strong>oma laoseisu</strong> (müüki tagasi) ja
                  müük läheb edaspidi oma laost enne dropshippi. «Valmis» eemaldamine võtab lisatud
                  koguse tagasi.
                </p>
              )}

              <ul className="space-y-2">
                {g.items.map((it) => {
                  const overdue = it.age_days != null && it.age_days > thrDays
                  const isDone = doneIds.has(it.return_id)
                  return (
                    <li
                      key={it.return_id}
                      className={`rounded-lg border p-3 flex flex-wrap items-center gap-x-4 gap-y-1 ${
                        isDone ? "bg-slate-50 border-slate-200 opacity-60" : "bg-white border-slate-200"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div
                          className="font-medium truncate"
                          title={it.product_title + (it.sku ? " · " + it.sku : "")}
                        >
                          {isDone && <span className="text-emerald-600">✓ </span>}
                          {getProductTitle(
                            { title_et: it.title_et ?? undefined, title_en_clean: it.title_en_clean ?? undefined, title: it.product_title },
                            locale,
                          )}
                        </div>
                        <div className="text-xs text-slate-500 flex flex-wrap gap-x-3 gap-y-0.5 mt-0.5">
                          <span>Tellimus #{it.order_display_id ?? "?"}</span>
                          <span>Tagastus #{it.return_display_id ?? "?"}</span>
                          <span>{it.quantity} tk</span>
                          <span>≈ {eur(it.line_cost_net_cents)}</span>
                          {it.disposition_condition && (
                            <span>{outletConditionLabel(it.disposition_condition, "et")}</span>
                          )}
                          {it.age_days != null && (
                            <span className={overdue ? "font-semibold text-red-600" : ""}>
                              {it.age_days} p ootel{overdue ? " ⚠" : ""}
                            </span>
                          )}
                        </div>
                        {it.disposition_detail && (
                          <div className="text-xs text-slate-400 mt-0.5">{it.disposition_detail}</div>
                        )}
                      </div>
                      {/* Outlet-saatus: loo Outlet-kuulutus (= käitlemine). Teised saatused: käideldud-märge. */}
                      {code === "outlet" && !isDone && (
                        <a
                          href={`/xl-admin/outlet/${it.return_id}`}
                          className="shrink-0 rounded-md bg-sky-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-sky-700"
                        >
                          🏷 Loo Outlet-kuulutus →
                        </a>
                      )}
                      {isDone ? (
                        <button
                          onClick={() => setDone(it.return_id, false)}
                          disabled={busy === it.return_id}
                          className="shrink-0 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          {busy === it.return_id ? "…" : "↶ Võta tagasi"}
                        </button>
                      ) : (
                        <button
                          onClick={() => setDone(it.return_id, true)}
                          disabled={busy === it.return_id}
                          className="shrink-0 rounded-md bg-[#0b7d79] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#095f5c] disabled:opacity-50"
                        >
                          {busy === it.return_id ? "…" : "Käideldud ✓"}
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
      </div>
    </div>
  )
}
