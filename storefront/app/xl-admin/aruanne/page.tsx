/**
 * Kuu aruanne — XL Admin (TASK 3).
 *
 * Server-component: layout gate'ib auth'i. Loeb backend `/admin/xl-report?month=YYYY-MM`
 * (vaikimisi jooksev kuu). Renderdab MÜÜK · TAGASTUSED · KAUBA SAATUS · OUTLET · NETO +
 * KONTROLL-värav. Eksport (Excel/CSV) = /xl-admin/aruanne/export link (proxy backend).
 */
import { activeSite } from "@/lib/site-profile"
import { readAdminSession } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import AruanneClient, { type MonthlyReport } from "@/components/admin/AruanneClient"

export const dynamic = "force-dynamic"
export const revalidate = 0

function currentMonthEt(): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: activeSite().timezone, year: "numeric", month: "2-digit" })
      .formatToParts(new Date())
      .map((x) => [x.type, x.value])
  ) as Record<string, string>
  return `${p.year}-${p.month}`
}

export default async function AruannePage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>
}) {
  await readAdminSession()
  const sp = await searchParams
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : currentMonthEt()

  let report: MonthlyReport | null = null
  let loadError: string | null = null
  try {
    const data = await medusaAdminFetch<{ ok: boolean; report: MonthlyReport }>(
      `/admin/xl-report?month=${encodeURIComponent(month)}`,
      { method: "GET" }
    )
    report = data.report
  } catch (e) {
    loadError = e instanceof Error ? e.message : "Aruande laadimine ebaõnnestus"
  }

  return <AruanneClient month={month} report={report} loadError={loadError} />
}
