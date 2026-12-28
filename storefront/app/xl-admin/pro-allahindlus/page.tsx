/**
 * PRO-allahindlus (Moodul 4) — tarnija edasimüüja-allahindluse haldus koos AJALOOGA.
 *
 * Tarmo saab muuta VEVOR PRO-taset (praegu 5%, vahemik 2%..15%) ILMA koodi/yaml-i
 * puutumata. Salvestus → xl_setting + xl_setting_history (backend SSoT). Hinnamootor
 * (pipeline-reprice) loeb seade → järgmine reprice rakendab. HINDU EI MUUDETA siit.
 *
 * Klient-komponent: GET/POST /api/admin/pro-allahindlus (proxy gate'ib admin-cookie'ga).
 */
"use client"

import { useEffect, useState, useCallback } from "react"

interface HistoryRow {
  id: string
  old_value: string | null
  new_value: string
  changed_at: string
  changed_by: string | null
  reason: string | null
}
interface ProData {
  supplier: string
  supplier_name: string
  key: string
  stored: string | null
  stored_num: number | null
  yaml_default: number
  effective: number
  source: "xl_setting" | "yaml_default"
  history: HistoryRow[]
}

const pct = (n: number) => `${(n * 100).toFixed(2)}%`
const fmtDate = (s: string) =>
  new Date(s).toLocaleString("et-EE", { dateStyle: "short", timeStyle: "short" })

export default function ProDiscountPage() {
  const [data, setData] = useState<ProData | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [inputPct, setInputPct] = useState("")
  const [reason, setReason] = useState("")
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setErr(null)
    try {
      const r = await fetch("/api/admin/pro-allahindlus?supplier=vevor", { cache: "no-store" })
      const j = await r.json()
      if (!j.ok) throw new Error(j.error || "Laadimine ebaõnnestus")
      setData(j.data as ProData)
      setInputPct(((j.data.effective as number) * 100).toString())
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const save = async () => {
    setMsg(null)
    setErr(null)
    const p = Number(inputPct.replace(",", "."))
    if (!Number.isFinite(p) || p < 0 || p >= 100) {
      setErr("Protsent peab olema 0 ≤ p < 100 (nt 5 = 5%)")
      return
    }
    const value = p / 100
    setSaving(true)
    try {
      const r = await fetch("/api/admin/pro-allahindlus", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ supplier: "vevor", value, reason: reason.trim() || null }),
      })
      const j = await r.json()
      if (!j.ok) throw new Error(j.error || j.result?.message || "Salvestus ebaõnnestus")
      const res = j.result
      setMsg(
        res?.changed
          ? `Salvestatud: ${pct(Number(res.old) || 0)} → ${pct(Number(res.value))}. ${res.note || ""}`
          : "Väärtus ei muutunud (sama kui enne)."
      )
      setReason("")
      await load()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const outOfRange =
    inputPct !== "" &&
    (() => {
      const p = Number(inputPct.replace(",", ".")) / 100
      return Number.isFinite(p) && (p < 0.02 || p > 0.15)
    })()

  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6">
      <h1 className="text-xl font-semibold text-slate-900">Tarnija PRO-allahindlus</h1>
      <p className="mt-1 text-sm text-slate-600">
        VEVOR edasimüüja-allahindlus (PRO-programm). Mõjutab ostukulu → jaehinda.
        Tüüpvahemik <strong>2%–15%</strong>. Muudatus salvestatakse ajalooga.
      </p>

      {loading && <p className="mt-6 text-slate-500">Laen…</p>}
      {err && (
        <div className="mt-4 rounded-md bg-rose-50 p-3 text-sm text-rose-800">{err}</div>
      )}
      {msg && (
        <div className="mt-4 rounded-md bg-emerald-50 p-3 text-sm text-emerald-800">{msg}</div>
      )}

      {data && (
        <>
          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="text-xs uppercase tracking-wide text-slate-500">Praegu kehtiv</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">
                {pct(data.effective)}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                allikas: {data.source === "xl_setting" ? "salvestatud seade" : "yaml vaikeväärtus"}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="text-xs uppercase tracking-wide text-slate-500">Yaml vaikeväärtus</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-700">
                {pct(data.yaml_default)}
              </div>
              <div className="mt-1 text-xs text-slate-500">suppliers.yaml</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="text-xs uppercase tracking-wide text-slate-500">Tarnija</div>
              <div className="mt-1 text-lg font-semibold text-slate-900">{data.supplier_name}</div>
              <div className="mt-1 text-xs text-slate-500">{data.key}</div>
            </div>
          </div>

          <div className="mt-6 rounded-lg border border-slate-200 bg-white p-4">
            <label className="block text-sm font-medium text-slate-800">
              Uus PRO-allahindlus (%)
            </label>
            <div className="mt-2 flex items-center gap-2">
              <input
                type="number"
                step="0.1"
                min="0"
                max="99"
                value={inputPct}
                onChange={(e) => setInputPct(e.target.value)}
                className="w-32 rounded-md border border-slate-300 px-3 py-2 text-lg tabular-nums"
              />
              <span className="text-slate-500">%</span>
            </div>
            {outOfRange && (
              <p className="mt-2 text-sm text-amber-700">
                ⚠️ Väljaspool tüüpvahemikku 2%–15% — kontrolli, kas see on õige PRO-tase.
              </p>
            )}
            <label className="mt-4 block text-sm font-medium text-slate-800">
              Põhjus (valikuline, läheb ajalukku)
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="nt VEVOR tõstis PRO-taseme 7%-ile"
              className="mt-2 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="mt-4 flex items-center gap-3">
              <button
                onClick={save}
                disabled={saving}
                className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {saving ? "Salvestan…" : "Salvesta seade"}
              </button>
              <span className="text-xs text-slate-500">
                Hinnad muutuvad alles järgmisel reprice’il (eraldi samm).
              </span>
            </div>
          </div>

          <div className="mt-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <strong>NB:</strong> see leht ainult salvestab PRO-taseme. Hindu EI muudeta siit —
            hinnamootor (reprice) loeb seade ja rakendab JÄRGMISEL hinnavärskendusel.
            Marginaali-mõju täisraport (2% vs 5%) on eraldi:{" "}
            <code className="rounded bg-white px-1">reports/pro-discount-impact-2026-12-28.md</code>.
          </div>

          <h2 className="mt-8 text-lg font-semibold text-slate-900">Muudatuste ajalugu</h2>
          {data.history.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">Muudatusi veel pole.</p>
          ) : (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
                    <th className="py-2 pr-3">Aeg</th>
                    <th className="py-2 pr-3">Vana</th>
                    <th className="py-2 pr-3">Uus</th>
                    <th className="py-2 pr-3">Kes</th>
                    <th className="py-2">Põhjus</th>
                  </tr>
                </thead>
                <tbody>
                  {data.history.map((h) => (
                    <tr key={h.id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 whitespace-nowrap tabular-nums text-slate-600">
                        {fmtDate(h.changed_at)}
                      </td>
                      <td className="py-2 pr-3 tabular-nums text-slate-500">
                        {h.old_value != null ? pct(Number(h.old_value)) : "—"}
                      </td>
                      <td className="py-2 pr-3 tabular-nums font-medium text-slate-900">
                        {pct(Number(h.new_value))}
                      </td>
                      <td className="py-2 pr-3 text-slate-600">{h.changed_by || "—"}</td>
                      <td className="py-2 text-slate-600">{h.reason || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}
