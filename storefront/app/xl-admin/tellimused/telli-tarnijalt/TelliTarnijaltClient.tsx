"use client"

import { useCallback, useEffect, useState } from "react"
import { adminDate } from "@/lib/admin-format"

type Line = {
  title: string
  quantity: number
  supplier_sku: string | null
  supplier_url: string | null
  ean: string | null
}
type OrderGroup = {
  order_id: string
  display_id: number
  email: string
  created_at: string
  currency_code: string
  address: string
  lines: Line[]
}
type SupplierGroup = {
  slug: string
  name: string
  order_count: number
  line_count: number
  orders: OrderGroup[]
}
type QueueResp = { ok: boolean; suppliers?: SupplierGroup[]; generated_at?: string; error?: string }

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setDone(true)
          setTimeout(() => setDone(false), 1500)
        } catch {
          /* clipboard blokeeritud */
        }
      }}
      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
      data-testid="copy-btn"
    >
      {done ? "✓ Kopeeritud" : label}
    </button>
  )
}

export default function TelliTarnijaltClient() {
  const [data, setData] = useState<QueueResp | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [orderNos, setOrderNos] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    setLoading(true)
    setErr(null)
    try {
      const r = await fetch("/api/admin/supplier-queue", { cache: "no-store" })
      const j = (await r.json()) as QueueResp
      if (!j.ok) throw new Error(j.error || "Laadimine ebaõnnestus")
      setData(j)
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Laadimine ebaõnnestus")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function markOrdered(orderId: string, supplierSlug: string) {
    const key = `${orderId}:${supplierSlug}`
    setBusy(key)
    setErr(null)
    try {
      const r = await fetch("/api/admin/supplier-queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          order_id: orderId,
          supplier_slug: supplierSlug,
          supplier_order_no: (orderNos[key] || "").trim() || undefined,
        }),
      })
      const j = (await r.json()) as { ok: boolean; error?: string }
      if (!j.ok) throw new Error(j.error || "Märkimine ebaõnnestus")
      await load()
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Märkimine ebaõnnestus")
    } finally {
      setBusy(null)
    }
  }

  if (loading) return <div className="text-sm text-slate-500">Laadin…</div>
  if (err)
    return (
      <div className="rounded border border-red-300 bg-red-50 p-4 text-sm text-red-800">
        {err}{" "}
        <button type="button" onClick={() => void load()} className="underline">
          Proovi uuesti
        </button>
      </div>
    )

  const suppliers = data?.suppliers || []
  if (!suppliers.length)
    return (
      <div className="rounded border border-slate-200 bg-white p-6 text-sm text-slate-500" data-testid="queue-empty">
        Tarnijalt tellimata tellimusi pole. 🎉
      </div>
    )

  return (
    <div className="space-y-6" data-testid="supplier-queue">
      {suppliers.map((sup) => (
        <section key={sup.slug} className="rounded-lg border border-slate-200 bg-white" data-testid={`supplier-${sup.slug}`}>
          <header className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <h2 className="text-base font-bold">
              {sup.name}
              {sup.slug === "_määramata" && (
                <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                  tarnija määramata
                </span>
              )}
            </h2>
            <span className="text-xs text-slate-500 tabular-nums">
              {sup.order_count} tellimust · {sup.line_count} rida
            </span>
          </header>

          <div className="divide-y divide-slate-100">
            {sup.orders.map((o) => {
              const key = `${o.order_id}:${sup.slug}`
              const skuBlock = o.lines
                .map((l) => `${l.supplier_sku || "—"}\t${l.quantity}\t${l.title}`)
                .join("\n")
              return (
                <div key={o.order_id} className="px-4 py-4" data-testid="queue-order">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <span className="font-semibold">#{o.display_id}</span>
                    <span className="text-xs text-slate-500">{adminDate(o.created_at)}</span>
                    <span className="text-xs text-slate-500">{o.email}</span>
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    {/* Tarneaadress (dropship → tarnija saadab otse kliendile) */}
                    <div className="rounded border border-slate-200 bg-slate-50 p-3">
                      <div className="mb-1 flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-600">Tarneaadress (kliendile)</span>
                        <CopyButton text={o.address} label="Kopeeri aadress" />
                      </div>
                      <pre className="whitespace-pre-wrap text-xs text-slate-800">{o.address || "(aadress puudub)"}</pre>
                    </div>

                    {/* Read: SKU + kogus */}
                    <div className="rounded border border-slate-200 p-3">
                      <div className="mb-1 flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-600">Read (SKU · kogus)</span>
                        <CopyButton text={skuBlock} label="Kopeeri SKU-d" />
                      </div>
                      <table className="w-full text-xs">
                        <tbody>
                          {o.lines.map((l, i) => (
                            <tr key={i} className="border-t border-slate-100 first:border-0">
                              <td className="py-1 pr-2 font-mono text-slate-800">
                                {l.supplier_url ? (
                                  <a href={l.supplier_url} target="_blank" rel="noreferrer" className="text-[#0b7d79] hover:underline">
                                    {l.supplier_sku || "—"}
                                  </a>
                                ) : (
                                  l.supplier_sku || "—"
                                )}
                              </td>
                              <td className="py-1 pr-2 text-right tabular-nums font-semibold">{l.quantity}×</td>
                              <td className="py-1 text-slate-600">{l.title}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Märgi tellituks */}
                  {sup.slug !== "_määramata" && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        placeholder="Tarnija tellimuse-nr (valikuline)"
                        value={orderNos[key] || ""}
                        onChange={(e) => setOrderNos((m) => ({ ...m, [key]: e.target.value }))}
                        className="rounded border border-slate-300 px-2 py-1 text-sm"
                        data-testid="supplier-order-no"
                      />
                      <button
                        type="button"
                        onClick={() => void markOrdered(o.order_id, sup.slug)}
                        disabled={busy === key}
                        className="rounded bg-[#0b7d79] px-3 py-1.5 text-sm font-medium text-white hover:bg-[#096360] disabled:opacity-50"
                        data-testid="mark-ordered"
                      >
                        {busy === key ? "Märgin…" : "Märgi tellituks"}
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
