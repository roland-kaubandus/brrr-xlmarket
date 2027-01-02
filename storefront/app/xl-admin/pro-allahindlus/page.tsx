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
import { adminDateTime } from "@/lib/admin-format"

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
const fmtDate = (s: string) => adminDateTime(s)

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

      <div className="my-10 border-t border-slate-200" />
      <ShippingSection />
    </div>
  )
}

// ── Tarnija tarnetasu (hinnang) — PRO-allahindluse kõrval, sama ajaloo-muster ──
interface ShipData {
  supplier: string
  supplier_name: string
  key: string
  stored: string | null
  stored_num: number | null
  yaml_default: number | null
  effective: number | null
  source: "xl_setting" | "yaml_default" | "none"
  customer_shipping_net: number
  loss_now: { count: number; scanned: number; threshold_net_eur: number } | null
  history: HistoryRow[]
}
interface LossInfo {
  count: number
  scanned: number
  threshold_net_eur: number
  shipping_net_eur: number
  customer_shipping_net_eur: number
  margin_floor_eur: number | null
  examples: { id: string; title: string | null; margin_eur: number; gross_eur: number }[]
}

const eur = (n: number | null | undefined) =>
  n == null ? "—" : `${n.toFixed(2).replace(".", ",")} €`

function ShippingSection() {
  const [data, setData] = useState<ShipData | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [inputEur, setInputEur] = useState("")
  const [reason, setReason] = useState("")
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [lossWarn, setLossWarn] = useState<LossInfo | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setErr(null)
    try {
      const r = await fetch("/api/admin/tarnetasu?supplier=vevor", { cache: "no-store" })
      const j = await r.json()
      if (!j.ok) throw new Error(j.error || "Laadimine ebaõnnestus")
      const d = j.data as ShipData
      setData(d)
      setInputEur(d.effective != null ? String(d.effective) : "")
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const doSave = async (confirm: boolean) => {
    setMsg(null)
    setErr(null)
    const v = Number(inputEur.replace(",", "."))
    if (!Number.isFinite(v) || v < 0 || v > 10000) {
      setErr("Tarnetasu peab olema EUR arv 0 ≤ v ≤ 10000 (nt 10 = 10 €)")
      return
    }
    setSaving(true)
    try {
      const r = await fetch("/api/admin/tarnetasu", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ supplier: "vevor", value: v, reason: reason.trim() || null, confirm }),
      })
      const j = await r.json()
      if (r.status === 409 && j.needs_confirm) {
        setLossWarn(j.loss as LossInfo)
        return
      }
      if (!j.ok) throw new Error(j.error || j.message || "Salvestus ebaõnnestus")
      const res = j.result
      setLossWarn(null)
      setMsg(
        res?.changed
          ? `Salvestatud: ${eur(Number(res.old))} → ${eur(Number(res.value))}. ${res.note || ""}`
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

  return (
    <div>
      <h1 className="text-xl font-semibold text-slate-900">Tarnija tarnetasu (hinnang)</h1>
      <p className="mt-1 text-sm text-slate-600">
        VEVOR tarnetasu on ≈ <strong>10 € neto / tellimus</strong> (fikseeritud, ükskõik mitu toodet).
        Hinnang rakendub <strong>kohe</strong> (tellimuse-marginaal + kuuaruanne, märk ≈); päris arve
        saabudes asendub tegelikuga (✓). Muudatus salvestatakse ajalooga.
      </p>

      {loading && <p className="mt-6 text-slate-500">Laen…</p>}
      {err && <div className="mt-4 rounded-md bg-rose-50 p-3 text-sm text-rose-800">{err}</div>}
      {msg && <div className="mt-4 rounded-md bg-emerald-50 p-3 text-sm text-emerald-800">{msg}</div>}

      {data && (
        <>
          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="text-xs uppercase tracking-wide text-slate-500">Praegu kehtiv</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">
                {eur(data.effective)}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                allikas: {data.source === "xl_setting" ? "salvestatud seade" : data.source === "yaml_default" ? "yaml vaikeväärtus" : "puudub"}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="text-xs uppercase tracking-wide text-slate-500">Yaml vaikeväärtus</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-700">
                {eur(data.yaml_default)}
              </div>
              <div className="mt-1 text-xs text-slate-500">suppliers.yaml</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="text-xs uppercase tracking-wide text-slate-500">Kliendi tarne (neto)</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-700">
                {eur(data.customer_shipping_net)}
              </div>
              <div className="mt-1 text-xs text-slate-500">madalaim aktiivne tarneviis</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="text-xs uppercase tracking-wide text-slate-500">Kahjumis üksikmüügil</div>
              <div
                className={`mt-1 text-2xl font-semibold tabular-nums ${
                  data.loss_now && data.loss_now.count > 0 ? "text-rose-700" : "text-emerald-700"
                }`}
              >
                {data.loss_now ? data.loss_now.count : "—"}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {data.loss_now ? `toodet (alla ${eur(data.loss_now.threshold_net_eur)})` : "praegu"}
              </div>
            </div>
          </div>

          <div className="mt-6 rounded-lg border border-slate-200 bg-white p-4">
            <label className="block text-sm font-medium text-slate-800">
              Uus tarnetasu hinnang (€ neto / tellimus)
            </label>
            <div className="mt-2 flex items-center gap-2">
              <input
                type="number"
                step="0.5"
                min="0"
                value={inputEur}
                onChange={(e) => {
                  setInputEur(e.target.value)
                  setLossWarn(null)
                }}
                className="w-32 rounded-md border border-slate-300 px-3 py-2 text-lg tabular-nums"
              />
              <span className="text-slate-500">€</span>
            </div>
            <label className="mt-4 block text-sm font-medium text-slate-800">
              Põhjus (valikuline, läheb ajalukku)
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="nt VEVOR tõstis tarnetasu 12 €-ile"
              className="mt-2 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />

            {lossWarn && (
              <div className="mt-4 rounded-md border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900">
                <p className="font-semibold">
                  ⚠️ Hoiatus: {lossWarn.count} toodet jääks üksikmüügil kahjumisse
                </p>
                <p className="mt-1">
                  Selle tarnetasu ({eur(Number(inputEur.replace(",", ".")))}) juures on{" "}
                  {lossWarn.count} toote neto-marginaal väiksem kui tarnija-tarne − kliendi-tarne ={" "}
                  {eur(lossWarn.shipping_net_eur)} − {eur(lossWarn.customer_shipping_net_eur)} ={" "}
                  <strong>{eur(lossWarn.threshold_net_eur)}</strong> (skännitud {lossWarn.scanned} toodet).
                </p>
                {lossWarn.examples.length > 0 && (
                  <ul className="mt-2 list-disc space-y-0.5 pl-5">
                    {lossWarn.examples.slice(0, 10).map((ex) => (
                      <li key={ex.id}>
                        {ex.title || ex.id} — marginaal {eur(ex.margin_eur)} (hind {eur(ex.gross_eur)})
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-3 flex items-center gap-3">
                  <button
                    onClick={() => doSave(true)}
                    disabled={saving}
                    className="rounded-md bg-rose-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                  >
                    {saving ? "Salvestan…" : "Salvesta ikka (kinnitan)"}
                  </button>
                  <button
                    onClick={() => setLossWarn(null)}
                    disabled={saving}
                    className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                  >
                    Tühista
                  </button>
                </div>
              </div>
            )}

            {!lossWarn && (
              <div className="mt-4 flex items-center gap-3">
                <button
                  onClick={() => doSave(false)}
                  disabled={saving}
                  className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                >
                  {saving ? "Salvestan…" : "Salvesta tarnetasu"}
                </button>
                <span className="text-xs text-slate-500">
                  Kahjumi-värav kontrollib enne salvestust (HINDU ei muudeta).
                </span>
              </div>
            )}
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
                        {h.old_value != null ? eur(Number(h.old_value)) : "—"}
                      </td>
                      <td className="py-2 pr-3 tabular-nums font-medium text-slate-900">
                        {eur(Number(h.new_value))}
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
