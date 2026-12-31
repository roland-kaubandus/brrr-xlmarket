"use client"

import { useState, useCallback } from "react"
import { getTranslations, t, type Locale } from "@/lib/i18n"

export interface StockRow {
  variant_id: string
  sku: string | null
  product_id: string | null
  title: string | null
  title_et: string | null
  variant_title: string | null
  handle: string | null
  thumbnail: string | null
  qty_on_hand: number
  avg_cost_net_cents: number
  value_net_cents: number
  updated_at: string
}
export interface StockListData {
  ok: boolean
  location: { id: string; label: string }
  rows: StockRow[]
  totals: { skus: number; units: number; value_net_cents: number }
}
interface LookupHit {
  id: string
  variant_id: string
  sku: string | null
  title: string | null
  title_et: string | null
  thumbnail: string | null
  cost_net: number | null
  in_stock: boolean | null
}
interface Movement {
  id: string
  delta: number
  reason: string
  ref: string | null
  unit_cost_net_cents: number | null
  actor: string | null
  note: string | null
  batch_id: string | null
  created_at: string
  undone_at: string | null
  undone_by: string | null
}

function eur(cents: number): string {
  return (cents / 100).toLocaleString("et-EE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €"
}
function dt(s: string | null): string {
  if (!s) return "—"
  try { return new Date(s).toLocaleString("et-EE", { dateStyle: "short", timeStyle: "short" }) } catch { return s }
}

const REASONS = ["receive", "adjust", "return", "cancel", "sale"] as const

export default function SeisClient({ initial, locale }: { initial: StockListData; locale: Locale }) {
  const dict = getTranslations(locale)
  const tr = (k: string) => t(dict, `admin.laoseis.${k}`)
  const [rows, setRows] = useState<StockRow[]>(initial.rows)
  const [totals, setTotals] = useState(initial.totals)
  const [showAll, setShowAll] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  // Otsing + valik
  const [q, setQ] = useState("")
  const [searching, setSearching] = useState(false)
  const [hits, setHits] = useState<LookupHit[] | null>(null)
  const [sel, setSel] = useState<LookupHit | null>(null)

  // Liikumis-vorm
  const [qty, setQty] = useState("1")
  const [cost, setCost] = useState("")
  const [reason, setReason] = useState<string>("receive")
  const [note, setNote] = useState("")

  // Ajalugu
  const [histFor, setHistFor] = useState<string | null>(null)
  const [hist, setHist] = useState<Movement[] | null>(null)

  // CSV
  const [csv, setCsv] = useState("")
  const [importRes, setImportRes] = useState<any | null>(null)
  const [lastBatch, setLastBatch] = useState<string | null>(null)

  const refresh = useCallback(async (all: boolean) => {
    const res = await fetch(`/api/admin/xl-stock${all ? "?all=1" : ""}`, { cache: "no-store" })
    const data = await res.json()
    if (data.ok) { setRows(data.rows); setTotals(data.totals) }
  }, [])

  async function doSearch() {
    if (q.trim().length < 2) return
    setSearching(true); setHits(null)
    try {
      const res = await fetch(`/api/admin/xl-product-lookup?q=${encodeURIComponent(q.trim())}&limit=20`, { cache: "no-store" })
      const data = await res.json()
      setHits(data.ok ? data.products : [])
    } catch { setHits([]) } finally { setSearching(false) }
  }

  async function submitMovement() {
    if (!sel) return
    const d = parseInt(qty, 10)
    if (!Number.isInteger(d) || d === 0) { setMsg({ ok: false, text: "Kogus peab olema nullist erinev täisarv" }); return }
    const delta = reason === "receive" || reason === "return" ? Math.abs(d) : -Math.abs(d)
    const unitCost = reason === "receive" && cost.trim() ? Math.round(parseFloat(cost.replace(",", ".")) * 100) : null
    setBusy(true); setMsg(null)
    try {
      const res = await fetch("/api/admin/xl-stock", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ variant_id: sel.variant_id, sku: sel.sku, delta, reason, unit_cost_net_cents: unitCost, note: note.trim() || null }),
      })
      const data = await res.json()
      if (data.ok) {
        setMsg({ ok: true, text: `${tr("resultOk")}: ${delta > 0 ? "+" : ""}${delta}` })
        setQty("1"); setCost(""); setNote("")
        await refresh(showAll)
      } else setMsg({ ok: false, text: `${tr("resultError")}: ${data.error || ""}` })
    } catch (e) { setMsg({ ok: false, text: String(e) }) } finally { setBusy(false) }
  }

  async function loadHistory(variantId: string) {
    setHistFor(variantId); setHist(null)
    try {
      const res = await fetch(`/api/admin/xl-stock/history?variant_id=${encodeURIComponent(variantId)}`, { cache: "no-store" })
      const data = await res.json()
      setHist(data.ok ? data.movements : [])
    } catch { setHist([]) }
  }

  async function undoMovement(id: string) {
    setBusy(true)
    try {
      const res = await fetch("/api/admin/xl-stock/undo", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ movement_id: id }),
      })
      const data = await res.json()
      if (data.ok) { await refresh(showAll); if (histFor) await loadHistory(histFor) }
      else setMsg({ ok: false, text: `${tr("resultError")}: ${data.error || ""}` })
    } finally { setBusy(false) }
  }

  async function runImport(dryRun: boolean) {
    if (!csv.trim()) return
    setBusy(true); setImportRes(null)
    try {
      const res = await fetch("/api/admin/xl-stock/import", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ csv, dry_run: dryRun }),
      })
      const data = await res.json()
      setImportRes(data)
      if (!dryRun && data.ok) { setLastBatch(data.batch_id || null); await refresh(showAll) }
    } catch (e) { setImportRes({ ok: false, error: String(e) }) } finally { setBusy(false) }
  }

  async function undoBatch(batchId: string) {
    setBusy(true)
    try {
      const res = await fetch("/api/admin/xl-stock/undo", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ batch_id: batchId }),
      })
      const data = await res.json()
      if (data.ok) { setLastBatch(null); setImportRes(null); await refresh(showAll) }
    } finally { setBusy(false) }
  }

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    if (!f) return
    const reader = new FileReader()
    reader.onload = () => setCsv(String(reader.result || ""))
    reader.readAsText(f)
  }

  return (
    <div className="space-y-6">
      {/* Kokkuvõte */}
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-3">
          <div className="text-xs text-[#64748B]">{tr("totalSkus")}</div>
          <div className="text-xl font-bold tabular-nums">{totals.skus}</div>
        </div>
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-3">
          <div className="text-xs text-[#64748B]">{tr("totalUnits")}</div>
          <div className="text-xl font-bold tabular-nums">{totals.units}</div>
        </div>
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-3">
          <div className="text-xs text-[#64748B]">{tr("totalValue")}</div>
          <div className="text-xl font-bold tabular-nums">{eur(totals.value_net_cents)}</div>
        </div>
      </div>

      {msg && (
        <div className={`rounded-lg border p-3 text-sm ${msg.ok ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-red-200 bg-red-50 text-red-700"}`}>
          {msg.text}
        </div>
      )}

      {/* Lisa / korrigeeri */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
        <h2 className="font-semibold mb-3">{tr("addTitle")}</h2>
        <div className="flex gap-2 mb-3">
          <input
            value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") doSearch() }}
            placeholder={tr("searchPlaceholder")}
            className="flex-1 rounded border border-[#CBD5E1] px-3 py-2 text-sm"
          />
          <button onClick={doSearch} disabled={searching} className="rounded bg-[#2563EB] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
            {searching ? tr("searching") : tr("searchBtn")}
          </button>
        </div>
        {hits && hits.length === 0 && <p className="text-sm text-[#64748B]">{tr("noResults")}</p>}
        {hits && hits.length > 0 && (
          <div className="max-h-48 overflow-y-auto border border-[#E2E8F0] rounded mb-3">
            {hits.map((h) => (
              <button key={h.variant_id} onClick={() => { setSel(h); setHits(null); setQ("") }}
                className="flex w-full items-center gap-3 border-b border-[#F1F5F9] px-3 py-2 text-left text-sm hover:bg-[#F8FAFC]">
                {h.thumbnail ? <img src={h.thumbnail} alt="" className="h-8 w-8 rounded object-cover" /> : <div className="h-8 w-8 rounded bg-[#F1F5F9]" />}
                <span className="flex-1">{h.title_et || h.title}</span>
                <span className="text-xs text-[#64748B]">{h.sku}</span>
              </button>
            ))}
          </div>
        )}
        {sel && (
          <div className="rounded border border-[#CBD5E1] bg-[#F8FAFC] p-3">
            <div className="mb-2 text-sm"><strong>{tr("selected")}:</strong> {sel.title_et || sel.title} <span className="text-xs text-[#64748B]">({sel.sku})</span></div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <label className="text-xs text-[#64748B]">{tr("reasonLabel")}
                <select value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1.5 text-sm text-[#1E293B]">
                  {REASONS.map((r) => <option key={r} value={r}>{tr(`reason${r.charAt(0).toUpperCase() + r.slice(1)}`)}</option>)}
                </select>
              </label>
              <label className="text-xs text-[#64748B]">{tr("qtyLabel")}
                <input type="number" value={qty} onChange={(e) => setQty(e.target.value)} className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1.5 text-sm" />
              </label>
              <label className="text-xs text-[#64748B]">{tr("costLabel")}
                <input type="number" step="0.01" value={cost} disabled={reason !== "receive"} onChange={(e) => setCost(e.target.value)}
                  className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1.5 text-sm disabled:bg-[#F1F5F9]" />
              </label>
              <label className="text-xs text-[#64748B]">{tr("noteLabel")}
                <input value={note} onChange={(e) => setNote(e.target.value)} className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1.5 text-sm" />
              </label>
            </div>
            <div className="mt-3 flex gap-2">
              <button onClick={submitMovement} disabled={busy} className="rounded bg-[#16A34A] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
                {busy ? tr("saving") : tr("addBtn")}
              </button>
              <button onClick={() => setSel(null)} className="rounded border border-[#CBD5E1] px-4 py-2 text-sm">{tr("close")}</button>
            </div>
          </div>
        )}
      </div>

      {/* Laoseis tabel */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-4 py-2">
          <label className="flex items-center gap-2 text-xs text-[#64748B]">
            <input type="checkbox" checked={showAll} onChange={(e) => { setShowAll(e.target.checked); refresh(e.target.checked) }} />
            {tr("showAll")}
          </label>
        </div>
        {rows.length === 0 ? (
          <p className="p-6 text-center text-sm text-[#64748B]">{tr("empty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-left text-xs text-[#64748B]">
                  <th className="px-4 py-2">{tr("colProduct")}</th>
                  <th className="px-4 py-2">{tr("colSku")}</th>
                  <th className="px-4 py-2 text-right">{tr("colQty")}</th>
                  <th className="px-4 py-2 text-right">{tr("colAvgCost")}</th>
                  <th className="px-4 py-2 text-right">{tr("colValue")}</th>
                  <th className="px-4 py-2">{tr("colUpdated")}</th>
                  <th className="px-4 py-2 text-right">{tr("colActions")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.variant_id} className="border-b border-[#F1F5F9]">
                    <td className="px-4 py-2">{r.title_et || r.title || r.variant_id}</td>
                    <td className="px-4 py-2 text-xs text-[#64748B]">{r.sku}</td>
                    <td className="px-4 py-2 text-right tabular-nums font-medium">{r.qty_on_hand}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{eur(r.avg_cost_net_cents)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{eur(r.value_net_cents)}</td>
                    <td className="px-4 py-2 text-xs text-[#64748B]">{dt(r.updated_at)}</td>
                    <td className="px-4 py-2 text-right">
                      <button onClick={() => loadHistory(r.variant_id)} className="text-xs text-[#2563EB] hover:underline">{tr("historyLoad")}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Ajalugu */}
      {histFor && (
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">{tr("historyTitle")}</h2>
            <button onClick={() => { setHistFor(null); setHist(null) }} className="text-sm text-[#64748B] hover:underline">{tr("close")}</button>
          </div>
          {!hist ? <p className="text-sm text-[#64748B]">…</p> : hist.length === 0 ? <p className="text-sm text-[#64748B]">—</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-left text-xs text-[#64748B]">
                    <th className="px-2 py-1">{tr("histWhen")}</th>
                    <th className="px-2 py-1">{tr("histReason")}</th>
                    <th className="px-2 py-1 text-right">{tr("histDelta")}</th>
                    <th className="px-2 py-1 text-right">{tr("histCost")}</th>
                    <th className="px-2 py-1">{tr("histActor")}</th>
                    <th className="px-2 py-1 text-right">{tr("colActions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {hist.map((m) => (
                    <tr key={m.id} className={`border-b border-[#F1F5F9] ${m.undone_at ? "text-[#94A3B8] line-through" : ""}`}>
                      <td className="px-2 py-1 text-xs">{dt(m.created_at)}</td>
                      <td className="px-2 py-1 text-xs">{m.reason}{m.note ? ` · ${m.note}` : ""}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{m.delta > 0 ? "+" : ""}{m.delta}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{m.unit_cost_net_cents != null ? eur(m.unit_cost_net_cents) : "—"}</td>
                      <td className="px-2 py-1 text-xs">{m.actor || "—"}</td>
                      <td className="px-2 py-1 text-right">
                        {m.undone_at ? <span className="text-xs">{tr("undone")}</span> :
                          <button onClick={() => undoMovement(m.id)} disabled={busy} className="text-xs text-red-600 hover:underline disabled:opacity-50">{tr("undoBtn")}</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* CSV-import */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
        <h2 className="font-semibold mb-1">{tr("importTitle")}</h2>
        <p className="mb-3 text-xs text-[#64748B]">{tr("importHint")}</p>
        <div className="mb-2 flex items-center gap-3">
          <input type="file" accept=".csv,text/csv" onChange={onFile} className="text-sm" />
        </div>
        <textarea value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={tr("importPaste")} rows={4}
          className="w-full rounded border border-[#CBD5E1] px-3 py-2 font-mono text-xs" />
        <div className="mt-2 flex flex-wrap gap-2">
          <button onClick={() => runImport(true)} disabled={busy || !csv.trim()} className="rounded border border-[#2563EB] px-4 py-2 text-sm font-medium text-[#2563EB] disabled:opacity-50">
            {tr("dryRunBtn")}
          </button>
          <button onClick={() => runImport(false)} disabled={busy || !csv.trim()} className="rounded bg-[#2563EB] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
            {busy ? tr("importing") : tr("executeBtn")}
          </button>
          {lastBatch && (
            <button onClick={() => undoBatch(lastBatch)} disabled={busy} className="rounded border border-red-500 px-4 py-2 text-sm font-medium text-red-600 disabled:opacity-50">
              {tr("importUndo")}
            </button>
          )}
        </div>
        {importRes && (
          <div className={`mt-3 rounded border p-3 text-sm ${importRes.ok ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"}`}>
            <div className="font-medium">{importRes.summary || importRes.error}</div>
            {Array.isArray(importRes.results) && importRes.results.some((r: any) => r.status === "error") && (
              <ul className="mt-2 list-disc pl-5 text-xs text-red-700">
                {importRes.results.filter((r: any) => r.status === "error").map((r: any, i: number) => (
                  <li key={i}>rida {r.line}: {r.sku_or_ean || ""} — {r.error}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
