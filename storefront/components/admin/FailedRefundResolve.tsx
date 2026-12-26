"use client"

/**
 * FailedRefundRow — ebaõnnestunud tagastusmakse "Lahenda" (käsitsi pangaülekanne) vorm.
 * Jagatud: kuu aruanne (AruanneClient) + tellimuse detail (OrderDetailClient).
 *
 * POST /xl-admin/aruanne/resolve-refund { refund_id, transfer_date, note } → backend
 * märgib montonio_refund failed→confirmed (manual) + tegevuslogi + Telegram. Kustutamist ei toimu.
 */
import { useState } from "react"
import { formatPrice } from "@/lib/medusa"

export interface FailedRefund {
  id: string
  displayId: number | null
  amountCents: number
  createdAt: string
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10)
}

export function FailedRefundRow({
  refund,
  currency,
  onResolved,
}: {
  refund: FailedRefund
  currency: string
  onResolved: () => void
}) {
  const [open, setOpen] = useState(false)
  const [date, setDate] = useState(todayIso())
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const eur = formatPrice(refund.amountCents, (currency || "EUR").toUpperCase(), "et")

  async function submit() {
    setBusy(true)
    setErr(null)
    try {
      const r = await fetch("/xl-admin/aruanne/resolve-refund", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ refund_id: refund.id, transfer_date: date, note }),
      })
      const j = (await r.json()) as { ok: boolean; error?: string }
      if (!r.ok || !j.ok) {
        setErr(j.error || "Lahendamine ebaõnnestus")
        setBusy(false)
        return
      }
      onResolved()
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Võrgu-viga")
      setBusy(false)
    }
  }

  return (
    <div className="rounded border border-red-200 bg-white px-3 py-2 text-sm">
      <div className="flex items-center justify-between gap-3">
        <span>
          {refund.displayId != null ? `Tellimus #${refund.displayId}` : "Tellimus —"} ·{" "}
          <span className="tabular-nums font-semibold">{eur}</span>
        </span>
        {!open && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="rounded bg-[#0b7d79] px-3 py-1 text-xs font-semibold text-white hover:bg-[#095f5c]"
          >
            Lahenda
          </button>
        )}
      </div>
      {open && (
        <div className="mt-2 space-y-2 border-t border-slate-100 pt-2">
          <p className="text-xs text-slate-500">
            Märgi raha käsitsi tagastatuks (pangaülekanne). Tagastus kinnitatakse (käsitsi) + lisatakse tegevuslogisse.
            Kustutamist ei toimu.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs text-slate-600">Ülekande kuupäev:</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="rounded border border-slate-300 px-2 py-1 text-xs"
            />
          </div>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Märkus (nt viitenumber) — valikuline"
            className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
          />
          {err && <p className="text-xs text-red-600">{err}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={submit}
              className="rounded bg-[#0b7d79] px-3 py-1 text-xs font-semibold text-white hover:bg-[#095f5c] disabled:opacity-50"
            >
              {busy ? "Salvestan…" : "Kinnita (tagastatud käsitsi)"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setOpen(false)}
              className="rounded border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Tühista
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
