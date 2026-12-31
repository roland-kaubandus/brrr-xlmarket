"use client"

import { useState, useCallback } from "react"
import { getTranslations, t, type Locale } from "@/lib/i18n"

export interface PoLine {
  id: string
  po_id: string
  variant_id: string
  sku: string | null
  qty_ordered: number
  qty_received: number
  expected_cost_net_cents: number | null
  actual_cost_net_cents: number | null
  created_at: string
}
export interface PurchaseOrder {
  id: string
  supplier_slug: string | null
  status: "draft" | "ordered" | "received" | "closed" | "cancelled"
  reference: string | null
  note: string | null
  actor: string | null
  ordered_at: string | null
  received_at: string | null
  created_at: string
  updated_at: string
  lines: PoLine[]
}
export interface PoListData {
  ok: boolean
  orders: PurchaseOrder[]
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
interface DraftLine {
  variant_id: string
  sku: string | null
  title: string
  qty_ordered: string
  expected_eur: string
}

function eur(cents: number | null): string {
  if (cents == null) return "—"
  return (cents / 100).toLocaleString("et-EE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €"
}
function dt(s: string | null): string {
  if (!s) return "—"
  try { return new Date(s).toLocaleString("et-EE", { dateStyle: "short", timeStyle: "short" }) } catch { return s }
}
function toCents(v: string): number | null {
  const t = v.trim()
  if (!t) return null
  const n = parseFloat(t.replace(",", "."))
  if (!Number.isFinite(n) || n < 0) return null
  return Math.round(n * 100)
}

const STATUS_COLORS: Record<string, string> = {
  draft: "bg-[#F1F5F9] text-[#475569]",
  ordered: "bg-amber-100 text-amber-800",
  received: "bg-emerald-100 text-emerald-800",
  closed: "bg-[#E2E8F0] text-[#64748B]",
  cancelled: "bg-red-100 text-red-700",
}

export default function OstudClient({ initial, locale }: { initial: PoListData; locale: Locale }) {
  const dict = getTranslations(locale)
  const tr = (k: string) => t(dict, `admin.ostutellimused.${k}`)
  const [orders, setOrders] = useState<PurchaseOrder[]>(initial.orders)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  // Uus PO
  const [supplier, setSupplier] = useState("")
  const [reference, setReference] = useState("")
  const [note, setNote] = useState("")
  const [draftLines, setDraftLines] = useState<DraftLine[]>([])

  // Otsing
  const [q, setQ] = useState("")
  const [searching, setSearching] = useState(false)
  const [hits, setHits] = useState<LookupHit[] | null>(null)

  // Detail / vastuvõtt
  const [openPo, setOpenPo] = useState<PurchaseOrder | null>(null)
  const [recv, setRecv] = useState<Record<string, { qty: string; cost: string }>>({})

  const refresh = useCallback(async () => {
    const res = await fetch("/api/admin/xl-purchase-order", { cache: "no-store" })
    const data = await res.json()
    if (data.ok) setOrders(data.orders)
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

  function addDraftLine(h: LookupHit) {
    setDraftLines((prev) => {
      if (prev.some((l) => l.variant_id === h.variant_id)) return prev
      return [...prev, {
        variant_id: h.variant_id,
        sku: h.sku,
        title: h.title_et || h.title || h.variant_id,
        qty_ordered: "1",
        expected_eur: h.cost_net != null ? (h.cost_net / 100).toFixed(2) : "",
      }]
    })
    setHits(null); setQ("")
  }

  function updateDraftLine(i: number, patch: Partial<DraftLine>) {
    setDraftLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)))
  }
  function removeDraftLine(i: number) {
    setDraftLines((prev) => prev.filter((_, idx) => idx !== i))
  }

  async function createPo() {
    if (draftLines.length === 0) { setMsg({ ok: false, text: tr("noLines") }); return }
    const lines = draftLines.map((l) => ({
      variant_id: l.variant_id,
      sku: l.sku,
      qty_ordered: parseInt(l.qty_ordered, 10) || 0,
      expected_cost_net_cents: toCents(l.expected_eur),
    }))
    setBusy(true); setMsg(null)
    try {
      const res = await fetch("/api/admin/xl-purchase-order", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ supplier_slug: supplier.trim() || null, reference: reference.trim() || null, note: note.trim() || null, lines }),
      })
      const data = await res.json()
      if (data.ok) {
        setMsg({ ok: true, text: tr("saved") })
        setSupplier(""); setReference(""); setNote(""); setDraftLines([])
        await refresh()
      } else setMsg({ ok: false, text: `${data.error || ""}` })
    } catch (e) { setMsg({ ok: false, text: String(e) }) } finally { setBusy(false) }
  }

  async function patchStatus(po: PurchaseOrder, status: string) {
    setBusy(true); setMsg(null)
    try {
      const res = await fetch(`/api/admin/xl-purchase-order/${encodeURIComponent(po.id)}`, {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }),
      })
      const data = await res.json()
      if (data.ok) { setOpenPo(data.order); await refresh() }
      else setMsg({ ok: false, text: `${data.error || ""}` })
    } finally { setBusy(false) }
  }

  async function openDetail(po: PurchaseOrder) {
    const res = await fetch(`/api/admin/xl-purchase-order/${encodeURIComponent(po.id)}`, { cache: "no-store" })
    const data = await res.json()
    if (data.ok) {
      setOpenPo(data.order)
      const init: Record<string, { qty: string; cost: string }> = {}
      for (const l of data.order.lines as PoLine[]) {
        const remaining = Math.max(0, l.qty_ordered - l.qty_received)
        init[l.id] = {
          qty: String(remaining),
          cost: l.expected_cost_net_cents != null ? (l.expected_cost_net_cents / 100).toFixed(2) : "",
        }
      }
      setRecv(init)
    }
  }

  async function confirmReceive() {
    if (!openPo) return
    const lines = Object.entries(recv)
      .map(([line_id, v]) => ({ line_id, qty: parseInt(v.qty, 10) || 0, actual_cost_net_cents: toCents(v.cost) ?? 0 }))
      .filter((l) => l.qty > 0)
    if (lines.length === 0) { setMsg({ ok: false, text: tr("noLines") }); return }
    setBusy(true); setMsg(null)
    try {
      const res = await fetch(`/api/admin/xl-purchase-order/${encodeURIComponent(openPo.id)}/receive`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lines }),
      })
      const data = await res.json()
      if (data.ok) { setMsg({ ok: true, text: tr("saved") }); setOpenPo(data.order); await openDetail(data.order); await refresh() }
      else setMsg({ ok: false, text: `${data.error || ""}` })
    } catch (e) { setMsg({ ok: false, text: String(e) }) } finally { setBusy(false) }
  }

  function statusLabel(s: string): string { return tr(`status${s.charAt(0).toUpperCase() + s.slice(1)}`) }

  return (
    <div className="space-y-6">
      {msg && (
        <div className={`rounded-lg border p-3 text-sm ${msg.ok ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-red-200 bg-red-50 text-red-700"}`}>
          {msg.text}
        </div>
      )}

      {/* Uus ostutellimus */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
        <h2 className="font-semibold mb-3">{tr("newTitle")}</h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3 mb-3">
          <label className="text-xs text-[#64748B]">{tr("supplierLabel")}
            <input value={supplier} onChange={(e) => setSupplier(e.target.value)} className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1.5 text-sm" />
          </label>
          <label className="text-xs text-[#64748B]">{tr("referenceLabel")}
            <input value={reference} onChange={(e) => setReference(e.target.value)} className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1.5 text-sm" />
          </label>
          <label className="text-xs text-[#64748B]">{tr("noteLabel")}
            <input value={note} onChange={(e) => setNote(e.target.value)} className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1.5 text-sm" />
          </label>
        </div>

        <div className="flex gap-2 mb-3">
          <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") doSearch() }}
            placeholder={tr("searchPlaceholder")} className="flex-1 rounded border border-[#CBD5E1] px-3 py-2 text-sm" />
          <button onClick={doSearch} disabled={searching} className="rounded bg-[#2563EB] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
            {searching ? tr("searching") : tr("searchBtn")}
          </button>
        </div>
        {hits && hits.length === 0 && <p className="text-sm text-[#64748B]">{tr("noResults")}</p>}
        {hits && hits.length > 0 && (
          <div className="max-h-48 overflow-y-auto border border-[#E2E8F0] rounded mb-3">
            {hits.map((h) => (
              <button key={h.variant_id} onClick={() => addDraftLine(h)}
                className="flex w-full items-center gap-3 border-b border-[#F1F5F9] px-3 py-2 text-left text-sm hover:bg-[#F8FAFC]">
                {h.thumbnail ? <img src={h.thumbnail} alt="" className="h-8 w-8 rounded object-cover" /> : <div className="h-8 w-8 rounded bg-[#F1F5F9]" />}
                <span className="flex-1">{h.title_et || h.title}</span>
                <span className="text-xs text-[#64748B]">{h.sku}</span>
              </button>
            ))}
          </div>
        )}

        {draftLines.length > 0 && (
          <div className="overflow-x-auto mb-3">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-left text-xs text-[#64748B]">
                  <th className="px-2 py-1">{tr("lineProduct")}</th>
                  <th className="px-2 py-1 text-right">{tr("lineQty")}</th>
                  <th className="px-2 py-1 text-right">{tr("lineExpected")}</th>
                  <th className="px-2 py-1"></th>
                </tr>
              </thead>
              <tbody>
                {draftLines.map((l, i) => (
                  <tr key={l.variant_id} className="border-b border-[#F1F5F9]">
                    <td className="px-2 py-1">{l.title} <span className="text-xs text-[#64748B]">{l.sku}</span></td>
                    <td className="px-2 py-1 text-right">
                      <input type="number" value={l.qty_ordered} onChange={(e) => updateDraftLine(i, { qty_ordered: e.target.value })}
                        className="w-20 rounded border border-[#CBD5E1] px-2 py-1 text-right text-sm" />
                    </td>
                    <td className="px-2 py-1 text-right">
                      <input type="number" step="0.01" value={l.expected_eur} onChange={(e) => updateDraftLine(i, { expected_eur: e.target.value })}
                        className="w-28 rounded border border-[#CBD5E1] px-2 py-1 text-right text-sm" />
                    </td>
                    <td className="px-2 py-1 text-right">
                      <button onClick={() => removeDraftLine(i)} className="text-xs text-red-600 hover:underline">{tr("lineRemove")}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <button onClick={createPo} disabled={busy || draftLines.length === 0}
          className="rounded bg-[#16A34A] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          {busy ? tr("creating") : tr("createBtn")}
        </button>
      </div>

      {/* Tellimuste nimekiri */}
      <div className="rounded-lg border border-[#E2E8F0] bg-white">
        <div className="border-b border-[#E2E8F0] px-4 py-2 font-semibold text-sm">{tr("listTitle")}</div>
        {orders.length === 0 ? (
          <p className="p-6 text-center text-sm text-[#64748B]">{tr("empty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-left text-xs text-[#64748B]">
                  <th className="px-4 py-2">{tr("colRef")}</th>
                  <th className="px-4 py-2">{tr("colSupplier")}</th>
                  <th className="px-4 py-2">{tr("colStatus")}</th>
                  <th className="px-4 py-2 text-right">{tr("colLines")}</th>
                  <th className="px-4 py-2">{tr("colCreated")}</th>
                  <th className="px-4 py-2 text-right"></th>
                </tr>
              </thead>
              <tbody>
                {orders.map((po) => (
                  <tr key={po.id} className="border-b border-[#F1F5F9]">
                    <td className="px-4 py-2">{po.reference || <span className="text-xs text-[#94A3B8]">{po.id}</span>}</td>
                    <td className="px-4 py-2">{po.supplier_slug || "—"}</td>
                    <td className="px-4 py-2">
                      <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_COLORS[po.status] || ""}`}>{statusLabel(po.status)}</span>
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{po.lines.length}</td>
                    <td className="px-4 py-2 text-xs text-[#64748B]">{dt(po.created_at)}</td>
                    <td className="px-4 py-2 text-right">
                      <button onClick={() => openDetail(po)} className="text-xs text-[#2563EB] hover:underline">{tr("detailBtn")}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Detail + vastuvõtt */}
      {openPo && (
        <div className="rounded-lg border border-[#2563EB] bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="font-semibold">{openPo.reference || openPo.id}</h2>
              <div className="text-xs text-[#64748B]">
                {openPo.supplier_slug || "—"} · <span className={`inline-block rounded-full px-2 py-0.5 ${STATUS_COLORS[openPo.status] || ""}`}>{statusLabel(openPo.status)}</span>
                {openPo.note ? ` · ${openPo.note}` : ""}
              </div>
            </div>
            <button onClick={() => setOpenPo(null)} className="text-sm text-[#64748B] hover:underline">{tr("close")}</button>
          </div>

          {/* Staatuse tegevused */}
          <div className="mb-4 flex flex-wrap gap-2">
            {openPo.status === "draft" && (
              <button onClick={() => patchStatus(openPo, "ordered")} disabled={busy}
                className="rounded bg-amber-500 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">{tr("markOrdered")}</button>
            )}
            {(openPo.status === "draft" || openPo.status === "ordered") && (
              <button onClick={() => patchStatus(openPo, "cancelled")} disabled={busy}
                className="rounded border border-red-500 px-3 py-1.5 text-xs font-medium text-red-600 disabled:opacity-50">{tr("markCancelled")}</button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-left text-xs text-[#64748B]">
                  <th className="px-2 py-1">{tr("lineProduct")}</th>
                  <th className="px-2 py-1 text-right">{tr("ordered")}</th>
                  <th className="px-2 py-1 text-right">{tr("received")}</th>
                  <th className="px-2 py-1 text-right">{tr("lineExpected")}</th>
                  {openPo.status !== "cancelled" && <th className="px-2 py-1 text-right">{tr("recvQty")}</th>}
                  {openPo.status !== "cancelled" && <th className="px-2 py-1 text-right">{tr("recvCost")}</th>}
                </tr>
              </thead>
              <tbody>
                {openPo.lines.map((l) => (
                  <tr key={l.id} className="border-b border-[#F1F5F9]">
                    <td className="px-2 py-1">{l.sku || l.variant_id}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{l.qty_ordered}</td>
                    <td className="px-2 py-1 text-right tabular-nums font-medium">{l.qty_received}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{eur(l.expected_cost_net_cents)}</td>
                    {openPo.status !== "cancelled" && (
                      <td className="px-2 py-1 text-right">
                        <input type="number" value={recv[l.id]?.qty ?? ""} onChange={(e) => setRecv((p) => ({ ...p, [l.id]: { qty: e.target.value, cost: p[l.id]?.cost ?? "" } }))}
                          className="w-20 rounded border border-[#CBD5E1] px-2 py-1 text-right text-sm" />
                      </td>
                    )}
                    {openPo.status !== "cancelled" && (
                      <td className="px-2 py-1 text-right">
                        <input type="number" step="0.01" value={recv[l.id]?.cost ?? ""} onChange={(e) => setRecv((p) => ({ ...p, [l.id]: { qty: p[l.id]?.qty ?? "", cost: e.target.value } }))}
                          className="w-28 rounded border border-[#CBD5E1] px-2 py-1 text-right text-sm" />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {openPo.status !== "cancelled" && openPo.status !== "closed" && (
            <div className="mt-3">
              <button onClick={confirmReceive} disabled={busy}
                className="rounded bg-[#16A34A] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
                {busy ? tr("receiving") : tr("receiveBtn")}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
