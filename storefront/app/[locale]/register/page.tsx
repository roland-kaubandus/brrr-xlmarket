"use client"

import { useState } from "react"
import { useRouter, usePathname } from "next/navigation"
import Link from "@/components/SafeLink"
import { register, createCustomerProfile, login, setToken } from "@/lib/auth"
import { getTranslations, t, isValidLocale, defaultLocale } from "@/lib/i18n"
import posthog from "posthog-js"

export default function RegisterPage() {
  const router = useRouter()
  const pathname = usePathname()
  const locale = pathname.split("/")[1] || "en"
  const dict = getTranslations(isValidLocale(locale) ? locale : defaultLocale)

  const [firstName, setFirstName] = useState("")
  const [lastName, setLastName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError("")
    setLoading(true)

    try {
      if (password.length < 8) throw new Error(t(dict, "j43.account.passwordMin8"))

      const { token } = await register(email, password)
      setToken(token)
      await createCustomerProfile(token, { email, first_name: firstName, last_name: lastName })
      // Medusa v2: register-token actor_id on tühi (pre-customer auth-identiteet) → EI resolvi
      // /store/customers/me. Pärast profiili loomist tuleb uuesti autentida, et saada
      // kliendi-seotud token (actor_id täidetud), muidu konto-leht suunab login'i.
      const { token: sessionToken } = await login(email, password)
      setToken(sessionToken)
      posthog.identify(email, { email, first_name: firstName, last_name: lastName })
      posthog.capture("user_registered", { email })
      router.push(`/${locale}/account`)
    } catch (err: any) {
      setError(err.message || t(dict, "j43.account.registrationFailed"))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-[420px]">
        <h1 className="text-[28px] font-bold text-[#1a1a2e] mb-2">{t(dict, "j43.account.createAccount")}</h1>
        <p className="text-sm text-[#64748B] mb-8">
          {t(dict, "j43.account.alreadyHaveAccount")}{" "}
          <Link href={`/${locale}/login`} className="text-[#0b7d79] font-medium hover:underline">
            {t(dict, "j43.account.signIn")}
          </Link>
        </p>

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="firstName" className="block text-sm font-medium text-[#1a1a2e] mb-1.5">
                {t(dict, "j43.account.firstName")}
              </label>
              <input
                id="firstName"
                type="text"
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className="w-full px-4 py-3 rounded-xl border border-[#E2E8F0] text-[#1a1a2e] text-sm focus:outline-none focus:ring-2 focus:ring-[#0ea5a0]/30 focus:border-[#0ea5a0] transition-all"
              />
            </div>
            <div>
              <label htmlFor="lastName" className="block text-sm font-medium text-[#1a1a2e] mb-1.5">
                {t(dict, "j43.account.lastName")}
              </label>
              <input
                id="lastName"
                type="text"
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className="w-full px-4 py-3 rounded-xl border border-[#E2E8F0] text-[#1a1a2e] text-sm focus:outline-none focus:ring-2 focus:ring-[#0ea5a0]/30 focus:border-[#0ea5a0] transition-all"
              />
            </div>
          </div>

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
              className="w-full px-4 py-3 rounded-xl border border-[#E2E8F0] text-[#1a1a2e] text-sm focus:outline-none focus:ring-2 focus:ring-[#0ea5a0]/30 focus:border-[#0ea5a0] transition-all"
              placeholder="you@email.com"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-sm font-medium text-[#1a1a2e] mb-1.5">
              {t(dict, "j43.account.password")}
            </label>
            <input
              id="password"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-4 py-3 rounded-xl border border-[#E2E8F0] text-[#1a1a2e] text-sm focus:outline-none focus:ring-2 focus:ring-[#0ea5a0]/30 focus:border-[#0ea5a0] transition-all"
              placeholder={t(dict, "j43.account.atLeast8")}
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3.5 bg-[#0ea5a0] hover:bg-[#0b7d79] disabled:bg-[#0ea5a0]/50 text-white font-semibold rounded-xl transition-colors text-sm"
          >
            {loading ? t(dict, "j43.account.creatingAccount") : t(dict, "j43.account.createAccount")}
          </button>

          <p className="text-xs text-[#94A3B8] text-center">
            {t(dict, "j43.account.agreePrefix")}{" "}
            <Link href={`/${locale}/tingimused`} className="underline">{t(dict, "j43.account.termsLink")}</Link>{" "}
            {t(dict, "j43.account.and")}{" "}
            <Link href={`/${locale}/privaatsus`} className="underline">{t(dict, "j43.account.privacyLink")}</Link>.
          </p>
        </form>
      </div>
    </div>
  )
}
