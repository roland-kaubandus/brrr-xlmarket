"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { outletConditionLabel } from "@/lib/return-taxonomy"
import type { Locale } from "@/lib/i18n"

export interface OutletListing {
  outlet_product_id: string
  sku: string
  qty: number
  condition: string
  listing_price_cents: number
  defect_description: string | null
  batch_id: string | null
  sold_at: string | null
  created_at: string
}

function eur(cents: number): string {
  return (cents / 100).toLocaleString("et-EE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €"
}

export default function OutletListClient({ listings, locale }: { listings: OutletListing[]; locale: Locale }) {
  const router = useRouter()
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [mode, setMode] = useState<"fixed" | "discount_pct">("discount_pct")
  const [value, setValue] = useState<string>("")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const active = useMemo(() => listings.filter((l) => !l.sold_at), [listings])

  function toggle(id: string) {
    setSel((p) => {
      const n = new Set(p)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }
  function toggleAll() {
    setSel((p) => (p.size === active.length ? new Set() : new Set(active.map((l) => l.outlet_product_id))))
  }

  async function applyBulk() {
    setErr(null)
    setMsg(null)
    if (sel.size === 0) return setErr("Vali vähemalt üks kuulutus")
    const num = parseFloat(value.replace(",", "."))
    if (!Number.isFinite(num) || num <= 0) return setErr("Sisesta kehtiv väärtus")
    const payloadValue = mode === "fixed" ? Math.round(num * 100) : num
    if (mode === "discount_pct" && num >= 95) return setErr("Allahindlus peab olema alla 95%")
    const label = mode === "fixed" ? `fikseeritud hind ${num.toFixed(2)} €` : `−${num}%`
    if (!confirm(`Rakenda ${label} ${sel.size} kuulutusele?`)) return
    setBusy(true)
    try {
      const r = await fetch("/api/admin/outlet-listing/bulk-price", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outlet_product_ids: Array.from(sel), mode, value: payloadValue }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.ok) throw new Error(j.error || `Massihind ebaõnnestus (${r.status})`)
      setMsg(`Uuendatud: ${j.updated} / ${j.matched} kuulutust. Hinnad jõustuvad otsingus pärast Meili-reindeksit.`)
      setSel(new Set())
      router.refresh()
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Massihind ebaõnnestus")
    } finally {
      setBusy(false)
    }
  }

  if (listings.length === 0) {
    return (
      <div className="rounded-lg bg-slate-50 border border-slate-200 p-8 text-center text-slate-600">
        Ühtegi Outlet-kuulutust pole veel. Loo esimene lao-järjekorrast.
      </div>
    )
  }

  return (
    <div>
      {/* Massihinna-riba */}
      <div className="sticky top-0 z-10 mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white p-3 text-sm shadow-sm">
        <span className="font-semibold">{sel.size} valitud</span>
        <select
          value={mode}
          onChange={(e) => setMode(e.target.value as "fixed" | "discount_pct")}
          className="rounded-md border border-slate-300 px-2 py-1.5"
        >
          <option value="discount_pct">−% praegusest</option>
          <option value="fixed">Fikseeritud hind (€)</option>
        </select>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          inputMode="decimal"
          placeholder={mode === "fixed" ? "nt 49.00" : "nt 20"}
          className="w-28 rounded-md border border-slate-300 px-2 py-1.5"
        />
        <button
          onClick={applyBulk}
          disabled={busy || sel.size === 0}
          className="rounded-md bg-[#0b7d79] px-4 py-1.5 font-semibold text-white hover:bg-[#095f5c] disabled:opacity-50"
        >
          {busy ? "…" : "Rakenda"}
        </button>
        <button onClick={() => router.refresh()} className="ml-auto rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50">
          ↻ Värskenda
        </button>
      </div>

      {err && <div className="mb-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{err}</div>}
      {msg && <div className="mb-3 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{msg}</div>}

      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              <th className="p-2">
                <input type="checkbox" checked={sel.size === active.length && active.length > 0} onChange={toggleAll} />
              </th>
              <th className="p-2">SKU</th>
              <th className="p-2">Seisund</th>
              <th className="p-2 text-right">Kogus</th>
              <th className="p-2 text-right">Hind</th>
              <th className="p-2">Partii</th>
              <th className="p-2">Olek</th>
            </tr>
          </thead>
          <tbody>
            {listings.map((l) => {
              const sold = !!l.sold_at
              return (
                <tr key={l.outlet_product_id} className={`border-t border-slate-100 ${sold ? "opacity-50" : ""}`}>
                  <td className="p-2">
                    <input
                      type="checkbox"
                      disabled={sold}
                      checked={sel.has(l.outlet_product_id)}
                      onChange={() => toggle(l.outlet_product_id)}
                    />
                  </td>
                  <td className="p-2 font-mono text-xs">
                    <a href={`/${locale}/toode/${l.outlet_product_id}`} className="text-[#0b7d79] hover:underline">
                      {l.sku}
                    </a>
                  </td>
                  <td className="p-2">{outletConditionLabel(l.condition, "et")}</td>
                  <td className="p-2 text-right tabular-nums">{l.qty}</td>
                  <td className="p-2 text-right tabular-nums font-medium">{eur(l.listing_price_cents)}</td>
                  <td className="p-2 font-mono text-xs text-slate-400">{l.batch_id || "—"}</td>
                  <td className="p-2">
                    {sold ? <span className="text-rose-600">Müüdud</span> : <span className="text-emerald-600">Müügis</span>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
