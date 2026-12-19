/**
 * Tegevuste-logi — XL Admini xl_admin_action_log vaade (B.5, AINULT admin-roll).
 *
 * Server-renderdatud (read-only): layout gate'ib auth'i, SEE leht gate'ib rolli (admin).
 * Loeb backend `/admin/xl-action-log` (medusaAdminFetch). Logi = tõe-allikas intsidendi-
 * uurimisel (HARD RULE #7) — ausalt kuvatud, raha + hädaabi-login esile tõstetud.
 */

import { readAdminSession } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"

export const dynamic = "force-dynamic"
export const revalidate = 0

interface LogRow {
  id: number
  created_at: string
  actor_email: string
  actor_role: string | null
  channel: string
  action: string
  entity_type: string | null
  entity_id: string | null
  detail: Record<string, unknown>
  ip: string | null
  undone_at: string | null
  undone_by: string | null
}

function fmt(ts: string): string {
  const d = new Date(ts)
  if (isNaN(d.getTime())) return ts
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

const MONEY_ACTIONS = new Set(["refund.issue", "refund.retry"])

export default async function LogiPage() {
  const session = await readAdminSession()
  if (!session || session.role !== "admin") {
    return (
      <div className="rounded-lg border border-amber-300 bg-amber-50 p-6 text-amber-900">
        <h1 className="text-lg font-bold mb-2">Tegevuste-logi</h1>
        <p>Ainult <strong>admin</strong>-rolliga kasutaja näeb tegevuste-logi.</p>
      </div>
    )
  }

  let rows: LogRow[] = []
  let loadError: string | null = null
  try {
    const data = await medusaAdminFetch<{ ok: boolean; rows?: LogRow[]; error?: string }>(
      "/admin/xl-action-log?limit=200",
      { method: "GET" }
    )
    if (data.ok && data.rows) rows = data.rows
    else loadError = data.error ?? "Logi ei laadinud"
  } catch (e) {
    loadError = e instanceof Error ? e.message : "Logi ei laadinud"
  }

  return (
    <div>
      <h1 className="text-xl font-bold text-slate-900 mb-1">Tegevuste-logi</h1>
      <p className="text-sm text-slate-500 mb-6">
        Kes, millal, mis — viimased {rows.length} tegevust. Raha-tegevused ja hädaabi-loginid esile tõstetud.
      </p>
      {loadError ? (
        <div className="rounded-lg border border-red-300 bg-red-50 p-4 text-red-800 text-sm mb-4">
          Viga logi laadimisel: {loadError}
        </div>
      ) : null}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-500 text-xs uppercase">
            <tr>
              <th className="text-left px-3 py-2">Aeg</th>
              <th className="text-left px-3 py-2">Tegija</th>
              <th className="text-left px-3 py-2">Tegevus</th>
              <th className="text-left px-3 py-2">Objekt</th>
              <th className="text-left px-3 py-2">Detailid</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const isMoney = MONEY_ACTIONS.has(r.action)
              const isEmergency = r.channel === "emergency-env"
              return (
                <tr key={r.id} className={isMoney ? "bg-amber-50" : isEmergency ? "bg-red-50" : ""}>
                  <td className="px-3 py-2 whitespace-nowrap text-slate-500 tabular-nums">{fmt(r.created_at)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <div className="text-slate-900">{r.actor_email}</div>
                    <div className="text-xs text-slate-400">
                      {r.actor_role ?? "?"}
                      {r.channel !== "ui" ? ` · ${r.channel}` : ""}
                    </div>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap font-mono text-xs">
                    {isMoney ? "💶 " : isEmergency ? "🚨 " : ""}
                    {r.action}
                    {r.undone_at ? <span className="ml-1 text-slate-400">(tagasi võetud)</span> : null}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-xs text-slate-600">
                    {r.entity_type ? `${r.entity_type}${r.entity_id ? `:${r.entity_id}` : ""}` : "—"}
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-600 max-w-[320px]">
                    <code className="break-all">{Object.keys(r.detail || {}).length ? JSON.stringify(r.detail) : "—"}</code>
                    {r.ip ? <span className="block text-slate-400">IP {r.ip}</span> : null}
                  </td>
                </tr>
              )
            })}
            {rows.length === 0 && !loadError ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-slate-400">
                  Tegevusi pole veel logitud.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  )
}
