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
  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <header className="bg-[#1a1a2e] text-white px-6 py-4 flex items-center gap-6 flex-wrap">
        <span className="font-bold text-lg">XL Admin</span>
        <nav className="flex gap-4 text-sm flex-wrap">
          <Link href="/xl-admin/tellimused" className="hover:text-[#FDE68A]">
            Tellimused
          </Link>
          <Link href="/xl-admin/ladu" className="hover:text-[#FDE68A]">
            Ladu
          </Link>
          <Link href="/xl-admin/taxonomy-health" className="hover:text-[#FDE68A]">
            Taxonomy Health
          </Link>
          <Link href="/xl-admin/review-bucket" className="hover:text-[#FDE68A]">
            Review-bucket
          </Link>
          <Link href="/xl-admin/categorization-queue" className="hover:text-[#FDE68A]">
            Categorization Queue
          </Link>
          <Link href="/xl-admin/categories" className="hover:text-[#FDE68A]">
            Kategooriad
          </Link>
          <Link href="/xl-admin/tooted" className="hover:text-[#FDE68A]">
            Tooted
          </Link>
          <Link href="/xl-admin/kalibreerimine" className="hover:text-[#FDE68A]">
            Kalibreerimine
          </Link>
          <Link href="/xl-admin/newsletter" className="hover:text-[#FDE68A]">
            Uudiskiri
          </Link>
          {isAdmin ? (
            <>
              <Link href="/xl-admin/kasutajad" className="hover:text-[#FDE68A]">
                Kasutajad
              </Link>
              <Link href="/xl-admin/logi" className="hover:text-[#FDE68A]">
                Logi
              </Link>
            </>
          ) : null}
        </nav>
        <span className="ml-auto flex items-center gap-3 text-xs text-slate-300">
          <Link
            href="/"
            className="px-3 py-1 rounded bg-[#0b7d79] text-white font-semibold hover:bg-[#095f5c]"
          >
            Vaata poodi
          </Link>
          <span>
            {session.name || session.email}
            <span className="ml-2 px-2 py-0.5 rounded-full bg-white/10">
              {session.role}
              {session.channel === "emergency-env" ? " · hädaabi" : ""}
            </span>
          </span>
        </span>
      </header>
      <main className="max-w-[1280px] mx-auto px-6 py-8">{children}</main>
    </div>
  )
}
