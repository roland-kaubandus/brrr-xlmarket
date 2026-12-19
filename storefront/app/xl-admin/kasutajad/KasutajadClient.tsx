"use client"

/**
 * KasutajadClient — kasutajate loend + loomine/muutmine/deaktiveerimine (B.5).
 * Mobiil-sõbralik: kaardid kitsal ekraanil, tabel laial. Kõik eesti keeles.
 * Mutatsioonid → /api/admin/xl-users (proxy: rolli-värav + logAction SSoT).
 */

import { useState } from "react"

export interface XlUser {
  id: string
  email: string
  role: "admin" | "ladu" | "müük"
  name: string | null
  active: boolean
  created_at: string
  created_by: string | null
  last_login_at: string | null
}

const ROLE_LABEL: Record<string, string> = {
  admin: "Admin (kõik)",
  ladu: "Ladu",
  müük: "Müük",
}
const ROLE_CLASS: Record<string, string> = {
  admin: "bg-indigo-100 text-indigo-800",
  ladu: "bg-emerald-100 text-emerald-800",
  müük: "bg-amber-100 text-amber-800",
}

function fmt(ts: string | null): string {
  if (!ts) return "—"
  const d = new Date(ts)
  if (isNaN(d.getTime())) return "—"
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export default function KasutajadClient({
  initialUsers,
  currentEmail,
}: {
  initialUsers: XlUser[]
  currentEmail: string
}) {
  const [users, setUsers] = useState<XlUser[]>(initialUsers)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null)

  // Loomis-vorm
  const [email, setEmail] = useState("")
  const [name, setName] = useState("")
  const [role, setRole] = useState<"admin" | "ladu" | "müük">("müük")
  const [password, setPassword] = useState("")

  async function refresh() {
    const r = await fetch("/api/admin/xl-users", { cache: "no-store" })
    const d = await r.json()
    if (d.ok && d.users) setUsers(d.users)
  }

  async function createUser(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      const r = await fetch("/api/admin/xl-users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, name, role, password }),
      })
      const d = await r.json()
      if (!r.ok || !d.ok) {
        setMsg({ kind: "err", text: d.error || "Loomine ebaõnnestus" })
      } else {
        setMsg({ kind: "ok", text: `Kasutaja ${d.user.email} loodud (${ROLE_LABEL[d.user.role]})` })
        setEmail("")
        setName("")
        setPassword("")
        setRole("müük")
        await refresh()
      }
    } catch {
      setMsg({ kind: "err", text: "Võrgu-viga" })
    } finally {
      setBusy(false)
    }
  }

  async function patchUser(id: string, patch: Record<string, unknown>, okText: string) {
    setBusy(true)
    setMsg(null)
    try {
      const r = await fetch("/api/admin/xl-users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...patch }),
      })
      const d = await r.json()
      if (!r.ok || !d.ok) setMsg({ kind: "err", text: d.error || "Muutmine ebaõnnestus" })
      else {
        setMsg({ kind: "ok", text: okText })
        await refresh()
      }
    } catch {
      setMsg({ kind: "err", text: "Võrgu-viga" })
    } finally {
      setBusy(false)
    }
  }

  async function setPasswordFor(u: XlUser) {
    const pw = window.prompt(`Uus parool kasutajale ${u.email} (vähemalt 8 märki):`)
    if (!pw) return
    if (pw.length < 8) {
      setMsg({ kind: "err", text: "Parool peab olema vähemalt 8 märki" })
      return
    }
    await patchUser(u.id, { password: pw }, `Parool uuendatud: ${u.email}`)
  }

  return (
    <div className="space-y-8">
      {msg ? (
        <div
          className={`rounded-lg p-3 text-sm ${
            msg.kind === "ok" ? "bg-emerald-50 text-emerald-800 border border-emerald-200" : "bg-red-50 text-red-800 border border-red-200"
          }`}
        >
          {msg.text}
        </div>
      ) : null}

      {/* Loomis-vorm */}
      <form onSubmit={createUser} className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <h2 className="font-semibold text-slate-900 mb-3">Lisa kasutaja</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block">
            <span className="text-xs text-slate-500">E-post</span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              placeholder="nimi@xlmarket.ee"
            />
          </label>
          <label className="block">
            <span className="text-xs text-slate-500">Nimi (valikuline)</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              placeholder="Mari Maasikas"
            />
          </label>
          <label className="block">
            <span className="text-xs text-slate-500">Roll</span>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as "admin" | "ladu" | "müük")}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="müük">Müük (tellimused, kliendid, RMA)</option>
              <option value="ladu">Ladu (väljastus, tagastuse-vastuvõtt)</option>
              <option value="admin">Admin (kõik)</option>
            </select>
          </label>
          <label className="block">
            <span className="text-xs text-slate-500">Parool (vähemalt 8 märki)</span>
            <input
              type="text"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              placeholder="esmane parool"
            />
          </label>
        </div>
        <button
          type="submit"
          disabled={busy}
          className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {busy ? "Salvestan…" : "Lisa kasutaja"}
        </button>
      </form>

      {/* Loend */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <h2 className="font-semibold text-slate-900 px-4 sm:px-5 py-3 border-b border-slate-100">
          Kasutajad ({users.length})
        </h2>
        <ul className="divide-y divide-slate-100">
          {users.map((u) => (
            <li key={u.id} className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-medium text-slate-900 truncate">{u.name || u.email}</span>
                  <span className={`text-xs px-2 py-0.5 rounded-full ${ROLE_CLASS[u.role]}`}>{ROLE_LABEL[u.role]}</span>
                  {!u.active ? <span className="text-xs px-2 py-0.5 rounded-full bg-slate-200 text-slate-600">Deaktiveeritud</span> : null}
                  {u.email === currentEmail ? <span className="text-xs text-slate-400">(sina)</span> : null}
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  {u.name ? `${u.email} · ` : ""}viimane login: {fmt(u.last_login_at)}
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  value={u.role}
                  disabled={busy}
                  onChange={(e) => patchUser(u.id, { role: e.target.value }, `Roll muudetud: ${u.email} → ${ROLE_LABEL[e.target.value]}`)}
                  className="rounded-lg border border-slate-300 px-2 py-1 text-xs bg-white"
                >
                  <option value="müük">Müük</option>
                  <option value="ladu">Ladu</option>
                  <option value="admin">Admin</option>
                </select>
                <button
                  onClick={() => setPasswordFor(u)}
                  disabled={busy}
                  className="rounded-lg border border-slate-300 px-3 py-1 text-xs text-slate-700 disabled:opacity-50"
                >
                  Parool
                </button>
                <button
                  onClick={() =>
                    patchUser(u.id, { active: !u.active }, `${u.active ? "Deaktiveeritud" : "Taasaktiveeritud"}: ${u.email}`)
                  }
                  disabled={busy || u.email === currentEmail}
                  title={u.email === currentEmail ? "Iseennast ei saa deaktiveerida" : ""}
                  className={`rounded-lg px-3 py-1 text-xs disabled:opacity-40 ${
                    u.active ? "border border-red-300 text-red-700" : "border border-emerald-300 text-emerald-700"
                  }`}
                >
                  {u.active ? "Deaktiveeri" : "Aktiveeri"}
                </button>
              </div>
            </li>
          ))}
          {users.length === 0 ? <li className="p-5 text-sm text-slate-400">Kasutajaid pole veel.</li> : null}
        </ul>
      </div>
    </div>
  )
}
