"use client"

/**
 * SetPasswordClient — avalik parooli-seadmine kutse/taastus-lingilt (B.5).
 * Loeb tokeni → /api/admin-konto/info (email+purpose) → vorm → /api/admin-konto/set-password.
 * Edu → suunab /admin-login'i. Token ei logita (HARD RULE #11).
 */

import { useEffect, useState } from "react"

type Info = { email: string; purpose: "invite" | "reset" } | null

export default function SetPasswordClient({ token }: { token: string }) {
  const [info, setInfo] = useState<Info>(null)
  const [loading, setLoading] = useState(true)
  const [invalid, setInvalid] = useState<string | null>(null)
  const [pw, setPw] = useState("")
  const [pw2, setPw2] = useState("")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (!token) {
      setInvalid("Link on puudulik (token puudub).")
      setLoading(false)
      return
    }
    ;(async () => {
      try {
        const r = await fetch(`/api/admin-konto/info?token=${encodeURIComponent(token)}`, { cache: "no-store" })
        const d = await r.json()
        if (!r.ok || !d.ok) setInvalid(d.error || "Link on kehtetu või aegunud.")
        else setInfo({ email: d.email, purpose: d.purpose === "reset" ? "reset" : "invite" })
      } catch {
        setInvalid("Võrgu-viga. Proovi hiljem uuesti.")
      } finally {
        setLoading(false)
      }
    })()
  }, [token])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setErr(null)
    if (pw.length < 8) {
      setErr("Parool peab olema vähemalt 8 tähemärki.")
      return
    }
    if (pw !== pw2) {
      setErr("Paroolid ei kattu.")
      return
    }
    setBusy(true)
    try {
      const r = await fetch("/api/admin-konto/set-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password: pw }),
      })
      const d = await r.json()
      if (!r.ok || !d.ok) setErr(d.error || "Parooli seadmine ebaõnnestus.")
      else {
        setDone(true)
        setTimeout(() => {
          window.location.href = "/admin-login"
        }, 2500)
      }
    } catch {
      setErr("Võrgu-viga.")
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">Laen…</div>
  }

  if (invalid) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center">
        <p className="text-sm text-red-800">{invalid}</p>
        <p className="text-xs text-red-600 mt-2">Palu administraatorilt uus link.</p>
      </div>
    )
  }

  if (done) {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 text-center">
        <p className="text-sm text-emerald-800 font-medium">Parool seatud! Konto on aktiivne.</p>
        <p className="text-xs text-emerald-700 mt-2">Suunan sisselogimisele…</p>
        <a href="/admin-login" className="inline-block mt-3 text-sm text-indigo-600 underline">
          Mine sisselogimisele
        </a>
      </div>
    )
  }

  return (
    <form onSubmit={submit} className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
      <p className="text-sm text-slate-600">
        {info?.purpose === "reset" ? "Sea uus parool kontole" : "Aktiveeri konto ja sea parool"}:{" "}
        <span className="font-medium text-slate-900">{info?.email}</span>
      </p>
      <label className="block">
        <span className="text-xs text-slate-500">Uus parool (vähemalt 8 tähemärki)</span>
        <input
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={pw}
          onChange={(e) => setPw(e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
      </label>
      <label className="block">
        <span className="text-xs text-slate-500">Korda parooli</span>
        <input
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={pw2}
          onChange={(e) => setPw2(e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
      </label>
      {err ? <p className="text-sm text-red-700">{err}</p> : null}
      <button
        type="submit"
        disabled={busy}
        className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        {busy ? "Salvestan…" : info?.purpose === "reset" ? "Sea uus parool" : "Aktiveeri konto"}
      </button>
    </form>
  )
}
