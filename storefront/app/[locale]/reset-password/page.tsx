"use client"

import { useState, useEffect, Suspense } from "react"
import { useRouter, usePathname, useSearchParams } from "next/navigation"
import Link from "@/components/SafeLink"
import { requestPasswordReset, confirmPasswordReset } from "@/lib/auth"
import { getTranslations, t, isValidLocale, defaultLocale } from "@/lib/i18n"

function ResetPasswordInner() {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const locale = pathname.split("/")[1] || "en"
  const dict = getTranslations(isValidLocale(locale) ? locale : defaultLocale)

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
      setConfirmError(t(dict, "j43.account.passwordMin8"))
      return
    }
    if (password !== password2) {
      setConfirmError(t(dict, "j43.account.passwordsNoMatch"))
      return
    }
    setConfirmLoading(true)
    try {
      await confirmPasswordReset(token, password)
      setDone(true)
      setTimeout(() => router.push(`/${locale}/login`), 2500)
    } catch (err: any) {
      setConfirmError(
        err.message || t(dict, "j43.account.linkInvalid")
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
              <h1 className="text-[28px] font-bold text-[#1a1a2e] mb-2">{t(dict, "j43.account.passwordChanged")}</h1>
              <p className="text-sm text-[#64748B]">
                {t(dict, "j43.account.redirectingSignIn")}
              </p>
            </div>
          ) : (
            <>
              <h1 className="text-[28px] font-bold text-[#1a1a2e] mb-2">{t(dict, "j43.account.newPassword")}</h1>
              <p className="text-sm text-[#64748B] mb-8">
                {t(dict, "j43.account.enterNewPassword")}
              </p>

              {confirmError && (
                <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">{confirmError}</div>
              )}

              <form onSubmit={handleConfirm} className="space-y-4">
                <div>
                  <label htmlFor="password" className="block text-sm font-medium text-[#1a1a2e] mb-1.5">
                    {t(dict, "j43.account.newPassword")}
                  </label>
                  <input
                    id="password"
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={inputClass}
                    placeholder={t(dict, "j43.account.atLeast8")}
                  />
                </div>
                <div>
                  <label htmlFor="password2" className="block text-sm font-medium text-[#1a1a2e] mb-1.5">
                    {t(dict, "j43.account.repeatPassword")}
                  </label>
                  <input
                    id="password2"
                    type="password"
                    required
                    minLength={8}
                    value={password2}
                    onChange={(e) => setPassword2(e.target.value)}
                    className={inputClass}
                    placeholder={t(dict, "j43.account.repeatNewPassword")}
                  />
                </div>
                <button type="submit" disabled={confirmLoading} className={btnClass}>
                  {confirmLoading
                    ? t(dict, "j43.account.saving")
                    : t(dict, "j43.account.saveNewPassword")}
                </button>
              </form>
            </>
          )
        ) : (
          // === E-POSTI KÜSIMISE VORM ===
          requested ? (
            <div className="text-center">
              <h1 className="text-[28px] font-bold text-[#1a1a2e] mb-2">{t(dict, "j43.account.checkEmail")}</h1>
              <p className="text-sm text-[#64748B] mb-6">
                {t(dict, "j43.account.resetSentInfo")}
              </p>
              <Link href={`/${locale}/login`} className="text-sm text-[#0b7d79] font-medium hover:underline">
                {t(dict, "j43.account.backToSignIn")}
              </Link>
            </div>
          ) : (
            <>
              <h1 className="text-[28px] font-bold text-[#1a1a2e] mb-2">{t(dict, "j43.account.resetPassword")}</h1>
              <p className="text-sm text-[#64748B] mb-8">
                {t(dict, "j43.account.resetIntro")}
              </p>

              <form onSubmit={handleRequest} className="space-y-4">
                <div>
                  <label htmlFor="email" className="block text-sm font-medium text-[#1a1a2e] mb-1.5">
                    {t(dict, "j43.account.email")}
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
                  {reqLoading ? t(dict, "j43.account.sending") : t(dict, "j43.account.sendLink")}
                </button>
              </form>

              <p className="mt-6 text-center text-sm text-[#64748B]">
                <Link href={`/${locale}/login`} className="text-[#0b7d79] font-medium hover:underline">
                  {t(dict, "j43.account.backToSignIn")}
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
