/**
 * Admin layout — simple internal dashboard shell.
 *
 * SECURITY (2026-06-05): layout JÕUSTAB nüüd auth'i — readAdminSession()
 * server-side, redirect /admin-login kui sessiooni pole. Gate'ib KÕIK
 * /xl-admin/* lehed (varem ainult obscurity). Write-API'd (/api/admin/*) olid
 * juba gate'itud. cookies() → leht dünaamiline (admin-lehel OK, ei cache'u).
 */

import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"
import { readAdminSession } from "@/lib/admin-session"
import { getMissingAdminEnv } from "@/lib/admin-env"
import AdminEnvError from "@/components/AdminEnvError"
import { getTranslations, t } from "@/lib/i18n"
import { getAdminLocale } from "@/lib/admin-locale"

export const metadata: Metadata = {
  robots: "noindex, nofollow",
  title: "Admin — XLmarket",
}

export const dynamic = "force-dynamic"

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // FAIL-LOUD: puuduvad env-id → selge vea-ekraan (nimekiri), MITTE 500 ega vaikne katkine leht.
  // Layout ei renderda {children} → alamlehe medusaAdminFetch ei käivitu.
  const missingEnv = getMissingAdminEnv()
  if (missingEnv.length) return <AdminEnvError missing={missingEnv} />

  const session = await readAdminSession()
  if (!session) redirect("/admin-login")
  const isAdmin = session.role === "admin"
  const locale = await getAdminLocale()
  const dict = getTranslations(locale)
  const linkCls = "hover:text-[#FDE68A]"
  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <header className="bg-[#1a1a2e] text-white px-6 py-4 flex items-center gap-6 flex-wrap">
        <span className="font-bold text-lg">{t(dict, "admin.brand")}</span>
        <nav className="flex gap-4 text-sm flex-wrap items-center">
          {/* Igapäevane menüü (Tarmo loetelu) */}
          <Link href="/xl-admin/tellimused" className={linkCls}>
            {t(dict, "admin.nav.tellimused")}
          </Link>
          <Link href="/xl-admin/ladu" className={linkCls}>
            {t(dict, "admin.nav.ladu")}
          </Link>
          <Link href="/xl-admin/outlet" className={linkCls}>
            {t(dict, "admin.nav.outlet")}
          </Link>
          <Link href="/xl-admin/tooted" className={linkCls}>
            {t(dict, "admin.nav.tooted")}
          </Link>
          <Link href="/xl-admin/newsletter" className={linkCls}>
            {t(dict, "admin.nav.uudiskiri")}
          </Link>
          {isAdmin ? (
            <Link href="/xl-admin/aruanne" className={linkCls}>
              {t(dict, "admin.nav.aruanne")}
            </Link>
          ) : null}
          {isAdmin ? (
            <>
              <Link href="/xl-admin/kasutajad" className={linkCls}>
                {t(dict, "admin.nav.kasutajad")}
              </Link>
              <Link href="/xl-admin/logi" className={linkCls}>
                {t(dict, "admin.nav.logi")}
              </Link>
              <Link href="/xl-admin/pro-allahindlus" className={linkCls}>
                PRO-allahindlus
              </Link>
            </>
          ) : null}
          {/* Tehniline — kokkuklapitav alammenüü (CSS-only details, server-safe) */}
          <details className="relative [&_summary::-webkit-details-marker]:hidden">
            <summary className="cursor-pointer list-none select-none hover:text-[#FDE68A] text-slate-300">
              {t(dict, "admin.nav.tehniline")} ▾
            </summary>
            <div className="absolute left-0 mt-2 z-20 flex flex-col gap-1 rounded-md bg-[#1a1a2e] border border-white/10 p-2 min-w-[190px] shadow-lg">
              <Link href="/xl-admin/categories" className={`${linkCls} px-2 py-1`}>
                {t(dict, "admin.nav.kategooriad")}
              </Link>
              <Link href="/xl-admin/taxonomy-health" className={`${linkCls} px-2 py-1`}>
                {t(dict, "admin.nav.taxonomyHealth")}
              </Link>
              <Link href="/xl-admin/review-bucket" className={`${linkCls} px-2 py-1`}>
                {t(dict, "admin.nav.reviewBucket")}
              </Link>
              <Link href="/xl-admin/categorization-queue" className={`${linkCls} px-2 py-1`}>
                {t(dict, "admin.nav.categorizationQueue")}
              </Link>
              <Link href="/xl-admin/kalibreerimine" className={`${linkCls} px-2 py-1`}>
                {t(dict, "admin.nav.kalibreerimine")}
              </Link>
            </div>
          </details>
        </nav>
        <span className="ml-auto flex items-center gap-3 text-xs text-slate-300">
          <Link
            href="/"
            className="px-3 py-1 rounded bg-[#0b7d79] text-white font-semibold hover:bg-[#095f5c]"
          >
            {t(dict, "admin.viewShop")}
          </Link>
          <span>
            {session.name || session.email}
            <span className="ml-2 px-2 py-0.5 rounded-full bg-white/10">
              {session.role}
              {session.channel === "emergency-env" ? ` · ${t(dict, "admin.emergency")}` : ""}
            </span>
          </span>
        </span>
      </header>
      <main className="max-w-[1280px] mx-auto px-6 py-8">{children}</main>
    </div>
  )
}
