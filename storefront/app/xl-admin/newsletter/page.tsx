/**
 * Uudiskiri — tellijate (newsletter_consent) vaade + CSV-eksport (ainult admin, GDPR).
 *
 * Loeb backend `/admin/newsletter` (medusaAdminFetch, server-side; layout gate'ib auth'i).
 * Server-renderdatud: filter = natiivne GET-vorm, leheküljestus = lingid, CSV = link
 * /api/admin/newsletter?format=csv (proxy gate'ib readAdminSession'iga). Minimaalne klient-JS.
 *
 * Tile'id (koond) tulevad SSoT-SQL-ist (sama, mida näitab weekly-qa Telegram) — HARD RULE #5.
 */

import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getTranslations, t } from "@/lib/i18n"
import { getAdminLocale } from "@/lib/admin-locale"

export const dynamic = "force-dynamic"
export const revalidate = 0

interface NewsletterRow {
  id: string
  email: string
  locale: string | null
  source: string | null
  status: string | null
  created_at: string | null
  confirmed_at: string | null
  unsubscribed_at: string | null
  consent_text_version: string | null
}
interface NewsletterStats {
  active_total: number
  unsubscribed_total: number
  pending_total: number
  week_new_total: number
  week_by_source: Record<string, number>
}
interface NewsletterData {
  table_exists: boolean
  stats: NewsletterStats | null
  total: number
  rows: NewsletterRow[]
}

const LIMIT = 100

const STATUS_LABEL: Record<string, string> = {
  confirmed: "Kinnitatud",
  pending: "Ootel",
  unsubscribed: "Loobunud",
}
const STATUS_CLASS: Record<string, string> = {
  confirmed: "bg-emerald-100 text-emerald-800",
  pending: "bg-amber-100 text-amber-800",
  unsubscribed: "bg-slate-200 text-slate-600",
}
const SOURCE_LABEL: Record<string, string> = {
  footer: "Jalus",
  header: "Päis",
  checkout: "Kassa",
  account: "Konto",
  purchase: "Ost",
  cart: "Korv (loobunud)",
}

function fmt(ts: string | null): string {
  if (!ts) return "—"
  const d = new Date(ts)
  if (isNaN(d.getTime())) return "—"
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function Tile({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
      <div className="text-xs uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-slate-500">{hint}</div>}
    </div>
  )
}

export default async function NewsletterPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const dict = getTranslations(await getAdminLocale())
  const sp = await searchParams
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || ""
  const q = one(sp.q).trim()
  const status = one(sp.status)
  const source = one(sp.source)
  const page = Math.max(1, Number(one(sp.page)) || 1)
  const offset = (page - 1) * LIMIT

  const qs = new URLSearchParams()
  if (q) qs.set("q", q)
  if (status) qs.set("status", status)
  if (source) qs.set("source", source)
  qs.set("limit", String(LIMIT))
  qs.set("offset", String(offset))

  let data: NewsletterData | null = null
  let error: string | null = null
  try {
    data = await medusaAdminFetch<NewsletterData>(`/admin/newsletter?${qs.toString()}`, { cache: "no-store" })
  } catch (err) {
    error = err instanceof Error ? err.message : String(err)
  }

  // CSV-link samade filtritega (leheküljestuseta — proxy lisab export=1)
  const csvQs = new URLSearchParams()
  if (q) csvQs.set("q", q)
  if (status) csvQs.set("status", status)
  if (source) csvQs.set("source", source)
  csvQs.set("format", "csv")

  const stats = data?.stats || null
  const total = data?.total ?? 0
  const rows = data?.rows ?? []
  const pageCount = Math.max(1, Math.ceil(total / LIMIT))

  // leheküljestuse-lingid (säilita filtrid)
  const pageHref = (p: number) => {
    const u = new URLSearchParams()
    if (q) u.set("q", q)
    if (status) u.set("status", status)
    if (source) u.set("source", source)
    if (p > 1) u.set("page", String(p))
    const s = u.toString()
    return s ? `?${s}` : "?"
  }

  return (
    <div>
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Uudiskiri — tellijad</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            {t(dict, "admin.newsletter.registerNote")} CSV-eksport GDPR-i jaoks — ainult admin.
          </p>
        </div>
        <a
          href={`/api/admin/newsletter?${csvQs.toString()}`}
          className="shrink-0 rounded-md bg-[#1a1a2e] px-4 py-2 text-sm font-medium text-white hover:bg-[#2a2a4e]"
        >
          Laadi CSV alla
        </a>
      </div>

      {error && (
        <div className="mb-6 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <strong>Ei saanud tellijaid lugeda:</strong> {error}
          <p className="mt-2 text-xs">Kontrolli MEDUSA_ADMIN_EMAIL/PASSWORD + backend&apos;i ühendust.</p>
        </div>
      )}

      {data && !data.table_exists && !error && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-8 text-center text-slate-600">
          Tabelit <code>newsletter_consent</code> pole veel — jooksuta{" "}
          <code className="rounded bg-slate-200 px-1">node scripts/setup-newsletter-consent.mjs</code>.
        </div>
      )}

      {data?.table_exists && (
        <>
          {stats && (
            <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Tile label="Aktiivseid" value={stats.active_total} hint="kinnitatud, pole loobunud" />
              <Tile
                label="Uusi sel nädalal"
                value={stats.week_new_total}
                hint={
                  Object.keys(stats.week_by_source).length
                    ? Object.entries(stats.week_by_source)
                        .map(([k, v]) => `${SOURCE_LABEL[k] || k} ${v}`)
                        .join(", ")
                    : "—"
                }
              />
              <Tile label="Ootel" value={stats.pending_total} hint="kinnitamata" />
              <Tile label="Loobunud" value={stats.unsubscribed_total} />
            </div>
          )}

          {/* Filter — natiivne GET-vorm (lähtestab page=1, kuna page pole väljade seas) */}
          <form method="GET" className="mb-4 flex flex-wrap items-end gap-3">
            <label className="flex flex-col text-xs text-slate-600">
              E-post sisaldab
              <input
                type="text"
                name="q"
                defaultValue={q}
                placeholder="näiteks @naissaar"
                className="mt-1 w-56 rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-900"
              />
            </label>
            <label className="flex flex-col text-xs text-slate-600">
              Staatus
              <select
                name="status"
                defaultValue={status}
                className="mt-1 rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-900"
              >
                <option value="">Kõik</option>
                <option value="confirmed">Kinnitatud</option>
                <option value="pending">Ootel</option>
                <option value="unsubscribed">Loobunud</option>
              </select>
            </label>
            <label className="flex flex-col text-xs text-slate-600">
              Allikas
              <select
                name="source"
                defaultValue={source}
                className="mt-1 rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-900"
              >
                <option value="">Kõik</option>
                <option value="footer">Jalus</option>
                <option value="header">Päis</option>
                <option value="checkout">Kassa</option>
                <option value="account">Konto</option>
                <option value="purchase">Ost</option>
                <option value="cart">Korv (loobunud)</option>
              </select>
            </label>
            <button
              type="submit"
              className="rounded-md border border-slate-300 bg-white px-4 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Filtreeri
            </button>
            {(q || status || source) && (
              <a href="?" className="px-2 py-1.5 text-sm text-slate-500 hover:text-slate-700 underline">
                Lähtesta
              </a>
            )}
          </form>

          <div className="mb-2 text-sm text-slate-500">
            {total} kirjet{total > LIMIT ? ` · lehekülg ${page}/${pageCount}` : ""}
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2 font-medium">E-post</th>
                  <th className="px-3 py-2 font-medium">Allikas</th>
                  <th className="px-3 py-2 font-medium">Staatus</th>
                  <th className="px-3 py-2 font-medium">Keel</th>
                  <th className="px-3 py-2 font-medium">Liitunud</th>
                  <th className="px-3 py-2 font-medium">Loobunud</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-3 py-8 text-center text-slate-400">
                      Ühtegi kirjet ei leitud.
                    </td>
                  </tr>
                )}
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100 last:border-0">
                    <td className="px-3 py-2 font-mono text-xs text-slate-800">{r.email}</td>
                    <td className="px-3 py-2 text-slate-600">{SOURCE_LABEL[r.source || ""] || r.source || "—"}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${
                          STATUS_CLASS[r.status || ""] || "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {STATUS_LABEL[r.status || ""] || r.status || "—"}
                      </span>
                    </td>
                    <td className="px-3 py-2 uppercase text-slate-500">{r.locale || "—"}</td>
                    <td className="px-3 py-2 tabular-nums text-slate-600">{fmt(r.created_at)}</td>
                    <td className="px-3 py-2 tabular-nums text-slate-500">{fmt(r.unsubscribed_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {pageCount > 1 && (
            <div className="mt-4 flex items-center justify-between text-sm">
              {page > 1 ? (
                <a href={pageHref(page - 1)} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-50">
                  ← Eelmine
                </a>
              ) : (
                <span className="px-3 py-1.5 text-slate-300">← Eelmine</span>
              )}
              <span className="text-slate-500">
                Lehekülg {page} / {pageCount}
              </span>
              {page < pageCount ? (
                <a href={pageHref(page + 1)} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-50">
                  Järgmine →
                </a>
              ) : (
                <span className="px-3 py-1.5 text-slate-300">Järgmine →</span>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
