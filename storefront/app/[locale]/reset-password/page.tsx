"use client"

import { useState, useEffect, Suspense } from "react"
import { useRouter, usePathname, useSearchParams } from "next/navigation"
import Link from "@/components/SafeLink"
import { requestPasswordReset, confirmPasswordReset } from "@/lib/auth"

function ResetPasswordInner() {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const locale = pathname.split("/")[1] || "en"
  const et = locale === "et"

  const token = searchParams.get("token") || ""

  // Email-request vorm (ilma tokenita)
  const [email, setEmail] = useState("")
  const [requested, setRequested] = useState(false)
  const [reqLoading, setReqLoading] = useState(false)

  // Uue-parooli vorm (tokeniga)
  const [password, setPassword] = useState("")
  const [password2, setPassword2] = useState("")
  const [confirmError, setConfirmError] = useState("")
  const [confirmLoading, setConfirmLoading] = useState(false)
  const [done, setDone] = useState(false)

  async function handleRequest(e: React.FormEvent) {
    e.preventDefault()
    setReqLoading(true)
    // Tagastab ALATI edukalt (no-leak) — ei paljasta, kas konto olemas.
    await requestPasswordReset(email, locale)
    setRequested(true)
    setReqLoading(false)
  }

  async function handleConfirm(e: React.FormEvent) {
    e.preventDefault()
    setConfirmError("")
    if (password.length < 8) {
      setConfirmError(et ? "Parool peab olema vähemalt 8 tähemärki" : "Password must be at least 8 characters")
      return
    }
    if (password !== password2) {
      setConfirmError(et ? "Paroolid ei kattu" : "Passwords do not match")
      return
    }
    setConfirmLoading(true)
    try {
      await confirmPasswordReset(token, password)
      setDone(true)
      setTimeout(() => router.push(`/${locale}/login`), 2500)
    } catch (err: any) {
      setConfirmError(
        err.message ||
          (et ? "Link on kehtetu või aegunud. Palun küsi uus." : "Link is invalid or expired. Please request a new one.")
      )
    } finally {
      setConfirmLoading(false)
    }
  }

  const inputClass =
    "w-full px-4 py-3 rounded-xl border border-[#E2E8F0] text-[#1a1a2e] text-sm focus:outline-none focus:ring-2 focus:ring-[#0ea5a0]/30 focus:border-[#0ea5a0] transition-all"
  const btnClass =
    "w-full py-3.5 bg-[#0ea5a0] hover:bg-[#0b7d79] disabled:bg-[#0ea5a0]/50 text-white font-semibold rounded-xl transition-colors text-sm"

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-[420px]">
        {token ? (
          // === UUE PAROOLI VORM ===
          done ? (
            <div className="text-center">
              <h1 className="text-[28px] font-bold text-[#1a1a2e] mb-2">{et ? "Parool vahetatud" : "Password changed"}</h1>
              <p className="text-sm text-[#64748B]">
                {et ? "Suuname sind sisselogimise lehele…" : "Redirecting you to sign in…"}
              </p>
            </div>
          ) : (
            <>
              <h1 className="text-[28px] font-bold text-[#1a1a2e] mb-2">{et ? "Uus parool" : "New password"}</h1>
              <p className="text-sm text-[#64748B] mb-8">
                {et ? "Sisesta uus parool oma kontole." : "Enter a new password for your account."}
              </p>

              {confirmError && (
                <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">{confirmError}</div>
              )}

              <form onSubmit={handleConfirm} className="space-y-4">
                <div>
                  <label htmlFor="password" className="block text-sm font-medium text-[#1a1a2e] mb-1.5">
                    {et ? "Uus parool" : "New password"}
                  </label>
                  <input
                    id="password"
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={inputClass}
                    placeholder={et ? "Vähemalt 8 tähemärki" : "At least 8 characters"}
                  />
                </div>
                <div>
                  <label htmlFor="password2" className="block text-sm font-medium text-[#1a1a2e] mb-1.5">
                    {et ? "Korda parooli" : "Repeat password"}
                  </label>
                  <input
                    id="password2"
                    type="password"
                    required
                    minLength={8}
                    value={password2}
                    onChange={(e) => setPassword2(e.target.value)}
                    className={inputClass}
                    placeholder={et ? "Korda uut parooli" : "Repeat new password"}
                  />
                </div>
                <button type="submit" disabled={confirmLoading} className={btnClass}>
                  {confirmLoading
                    ? et
                      ? "Salvestan…"
                      : "Saving…"
                    : et
                    ? "Salvesta uus parool"
                    : "Save new password"}
                </button>
              </form>
            </>
          )
        ) : (
          // === E-POSTI KÜSIMISE VORM ===
          requested ? (
            <div className="text-center">
              <h1 className="text-[28px] font-bold text-[#1a1a2e] mb-2">{et ? "Kontrolli e-posti" : "Check your email"}</h1>
              <p className="text-sm text-[#64748B] mb-6">
                {et
                  ? "Kui selle aadressiga konto on olemas, saatsime sulle parooli taastamise lingi. Link kehtib 15 minutit."
                  : "If an account exists for that address, we've sent you a password reset link. The link is valid for 15 minutes."}
              </p>
              <Link href={`/${locale}/login`} className="text-sm text-[#0b7d79] font-medium hover:underline">
                {et ? "Tagasi sisselogimisse" : "Back to sign in"}
              </Link>
            </div>
          ) : (
            <>
              <h1 className="text-[28px] font-bold text-[#1a1a2e] mb-2">{et ? "Taasta parool" : "Reset password"}</h1>
              <p className="text-sm text-[#64748B] mb-8">
                {et
                  ? "Sisesta oma e-posti aadress ja saadame sulle parooli taastamise lingi."
                  : "Enter your email address and we'll send you a password reset link."}
              </p>

              <form onSubmit={handleRequest} className="space-y-4">
                <div>
                  <label htmlFor="email" className="block text-sm font-medium text-[#1a1a2e] mb-1.5">
                    {et ? "E-post" : "Email"}
                  </label>
                  <input
                    id="email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={inputClass}
                    placeholder="you@email.com"
                  />
                </div>
                <button type="submit" disabled={reqLoading} className={btnClass}>
                  {reqLoading ? (et ? "Saadan…" : "Sending…") : et ? "Saada link" : "Send link"}
                </button>
              </form>

              <p className="mt-6 text-center text-sm text-[#64748B]">
                <Link href={`/${locale}/login`} className="text-[#0b7d79] font-medium hover:underline">
                  {et ? "Tagasi sisselogimisse" : "Back to sign in"}
                </Link>
              </p>
            </>
          )
        )}
      </div>
    </div>
  )
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetPasswordInner />
    </Suspense>
  )
}
