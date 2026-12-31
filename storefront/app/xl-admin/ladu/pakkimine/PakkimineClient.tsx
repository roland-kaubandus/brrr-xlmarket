"use client"

import { useState, useCallback } from "react"
import { getTranslations, t, type Locale } from "@/lib/i18n"

export interface PickItem {
  line_id: string
  sku: string | null
  variant_id: string | null
  product_title: string | null
  own_qty: number
  line_qty: number
  fulfilled_qty: number
  pick_qty: number
}
export interface PickOrder {
  order_id: string
  display_id: number | null
  created_at: string
  own_units_total: number
  pick_units_total: number
  items: PickItem[]
}
export interface PickListData {
  ok: boolean
  orders: PickOrder[]
  count: number
}

type RowState = "idle" | "picking" | "done" | "failed"

export default function PakkimineClient({ initial, locale }: { initial: PickListData; locale: Locale }) {
  const dict = getTranslations(locale)
  const [orders, setOrders] = useState<PickOrder[]>(initial.orders || [])
  const [state, setState] = useState<Record<string, RowState>>({})
  const [errText, setErrText] = useState<Record<string, string>>({})

  const dispatchOwn = useCallback(
    async (o: PickOrder) => {
      setState((s) => ({ ...s, [o.order_id]: "picking" }))
      setErrText((e) => ({ ...e, [o.order_id]: "" }))
      try {
        // Ainult oma-lao read (line_id) ja kogus = pick_qty (veel-väljastamata oma osa).
        const items = o.items
          .filter((i) => i.pick_qty > 0)
          .map((i) => ({ id: i.line_id, quantity: i.pick_qty }))
        const res = await fetch("/api/admin/orders/dispatch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ order_id: o.order_id, items }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok || !data?.ok) {
          setState((s) => ({ ...s, [o.order_id]: "failed" }))
          setErrText((e) => ({ ...e, [o.order_id]: String(data?.error || res.status) }))
          return
        }
        setState((s) => ({ ...s, [o.order_id]: "done" }))
        // Eemalda nimekirjast (väljastatud).
        setOrders((prev) => prev.filter((x) => x.order_id !== o.order_id))
      } catch (err) {
        setState((s) => ({ ...s, [o.order_id]: "failed" }))
        setErrText((e) => ({ ...e, [o.order_id]: err instanceof Error ? err.message : "error" }))
      }
    },
    []
  )

  if (!orders.length) {
    return <p className="text-sm text-[#64748B]">{t(dict, "admin.pakkimine.empty")}</p>
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm border-collapse" data-testid="pick-list-table">
        <thead>
          <tr className="border-b border-[#E2E8F0] text-left text-[#64748B]">
            <th className="py-2 pr-4 font-medium">{t(dict, "admin.pakkimine.colOrder")}</th>
            <th className="py-2 pr-4 font-medium">{t(dict, "admin.pakkimine.colItems")}</th>
            <th className="py-2 pr-4 font-medium text-right">{t(dict, "admin.pakkimine.colPickUnits")}</th>
            <th className="py-2 pr-4 font-medium">{t(dict, "admin.pakkimine.colAction")}</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((o) => {
            const st = state[o.order_id] || "idle"
            return (
              <tr key={o.order_id} className="border-b border-[#F1F5F9] align-top" data-testid={`pick-order-${o.order_id}`}>
                <td className="py-3 pr-4">
                  <div className="font-semibold text-[#1a1a2e]">#{o.display_id ?? "—"}</div>
                  <div className="text-xs text-[#94A3B8]">{new Date(o.created_at).toLocaleDateString(locale === "et" ? "et-EE" : "en-GB")}</div>
                </td>
                <td className="py-3 pr-4">
                  <ul className="flex flex-col gap-1">
                    {o.items.filter((i) => i.pick_qty > 0).map((i) => (
                      <li key={i.line_id} className="text-[13px] text-[#1E293B]">
                        <span className="font-medium">{i.product_title || i.sku || i.variant_id}</span>
                        {i.sku && <span className="text-[#94A3B8]"> · {i.sku}</span>}
                        <span className="text-[#64748B]"> × {i.pick_qty}</span>
                      </li>
                    ))}
                  </ul>
                </td>
                <td className="py-3 pr-4 text-right font-semibold tabular-nums">{o.pick_units_total}</td>
                <td className="py-3 pr-4">
                  <button
                    type="button"
                    disabled={st === "picking" || st === "done"}
                    onClick={() => dispatchOwn(o)}
                    data-testid={`pick-dispatch-${o.order_id}`}
                    className={
                      "px-3 py-1.5 rounded-lg text-xs font-medium border transition " +
                      (st === "done"
                        ? "border-green-200 bg-green-50 text-green-700"
                        : st === "picking"
                          ? "border-[#E2E8F0] bg-[#F8FAFC] text-[#94A3B8]"
                          : "border-[#2563EB] bg-[#2563EB] text-white hover:bg-[#1D4ED8]")
                    }
                  >
                    {st === "picking"
                      ? t(dict, "admin.pakkimine.picking")
                      : st === "done"
                        ? t(dict, "admin.pakkimine.done")
                        : t(dict, "admin.pakkimine.pickBtn")}
                  </button>
                  {st === "failed" && (
                    <div className="mt-1 text-xs text-red-600">
                      {t(dict, "admin.pakkimine.failed")}: {errText[o.order_id]}
                    </div>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
