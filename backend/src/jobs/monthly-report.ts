/**
 * monthly-report — KUU ARUANDE auto-Telegram kuu alguses (HARD RULE #6: masin ise).
 *
 * Jookseb iga kuu 1. kuupäeval → koostab EELMISE kuu aruande (buildMonthlyReport, sama SSoT
 * mis admin-route — HARD RULE #5) → saadab Telegrami kokkuvõtte. KONTROLL-värav kukub
 * (issues.length>0) → 🔴 fail-loud teade (HARD RULE #6: nähtavus).
 *
 * In-container job (lühikesed read-only päringud, oma pg-klient) — EI võta host stack-lukku
 * (HARD RULE #9 regiim = host-skriptid; read-only ei kirjuta).
 */
import type { MedusaContainer } from "@medusajs/framework/types"
import { Client } from "pg"
import { buildMonthlyReport, formatCentsPlain, type MonthlyReport } from "../lib/xl-report.js"
import { notifyTelegram } from "../lib/telegram.js"

function makeClient(): Client {
  if (process.env.DATABASE_URL) return new Client({ connectionString: process.env.DATABASE_URL })
  return new Client({
    host: process.env.PGHOST || "localhost",
    port: Number(process.env.PGPORT) || 5435,
    user: process.env.PGUSER || "xlmarket",
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || "xlmarket",
  })
}

function tallinnOffsetMinutes(date: Date): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Tallinn",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
  const p = Object.fromEntries(dtf.formatToParts(date).map((x) => [x.type, x.value])) as Record<string, string>
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second)
  return (asUTC - date.getTime()) / 60000
}
function tallinnWallToUtc(y: number, m0: number, d: number): Date {
  const guess = Date.UTC(y, m0, d, 0, 0, 0)
  return new Date(guess - tallinnOffsetMinutes(new Date(guess)) * 60000)
}
function tallinnYearMonth(date: Date): { y: number; m0: number } {
  const dtf = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Tallinn", year: "numeric", month: "2-digit" })
  const p = Object.fromEntries(dtf.formatToParts(date).map((x) => [x.type, x.value])) as Record<string, string>
  return { y: +p.year, m0: +p.month - 1 }
}

const ET_MONTHS = [
  "jaanuar", "veebruar", "märts", "aprill", "mai", "juuni",
  "juuli", "august", "september", "oktoober", "november", "detsember",
]

function summarize(r: MonthlyReport, label: string): string {
  const L = (c: number) => formatCentsPlain(c)
  const lines = [
    `📊 Kuu aruanne — ${label}`,
    ``,
    `MÜÜK: ${r.sales.orders} tellimust · ${L(r.sales.grandTotal)} (KM-ga)`,
    `  KM-ta ${L(r.sales.net)} · KM ${L(r.sales.vat)} (${r.sales.vatRate}%) · tarne ${L(r.sales.shippingGross)}`,
    `  Ostuhind ${L(r.sales.cogs)} · marginaal ${L(r.sales.marginEur)} (${r.sales.marginPct}%)`,
    `TAGASTUSED: ${r.returns.count} tk · ${L(r.returns.valueGross)} (${r.returns.pctOfSales}% müügist)`,
    `  Kreeditarveid ${r.returns.creditNotes} · raha tagastatud ${L(r.returns.refunded)}`,
    `KAUBA SAATUS: ` +
      r.dispositions.rows
        .filter((d) => d.tk > 0)
        .map((d) => `${d.code} ${d.tk}tk/${L(d.costNet)}`)
        .join(" · ") || "KAUBA SAATUS: —",
    `OUTLET: ${r.outlet.placements} tk (algne ostuhind ${L(r.outlet.originalCost)})`,
    `NETO: ${L(r.net.total)}  (neto müük ${L(r.net.netSales)} − neto ostuhind ${L(r.net.netCogs)} − praak ${L(r.net.writeOff)})`,
  ]
  if (r.control.problems.length > 0) {
    lines.push(``, `🔴 KONTROLL (${r.control.problems.length} probleemi):`)
    for (const i of r.control.problems) lines.push(`  • ${i}`)
  }
  if (r.control.warnings.length > 0) {
    lines.push(``, `🟡 Hoiatused (${r.control.warnings.length}, info):`)
    for (const i of r.control.warnings) lines.push(`  • ${i}`)
  }
  if (r.control.status === "green") {
    lines.push(``, `✅ KONTROLL roheline`)
  }
  return lines.join("\n")
}

export default async function monthlyReport(container: MedusaContainer): Promise<void> {
  const logger = container.resolve("logger")
  // EELMINE kuu Tallinnas (jooksva kuu 1. päev − 1 ms → eelmise kuu Y/M).
  const now = new Date()
  const { y, m0 } = tallinnYearMonth(now)
  const prevM0 = m0 === 0 ? 11 : m0 - 1
  const prevY = m0 === 0 ? y - 1 : y
  const from = tallinnWallToUtc(prevY, prevM0, 1)
  const to = tallinnWallToUtc(y, m0, 1)
  const label = `${ET_MONTHS[prevM0]} ${prevY}`

  const pg = makeClient()
  try {
    await pg.connect()
    const query = container.resolve("query") as any
    const report = await buildMonthlyReport({ from, to, query, pg })
    const msg = summarize(report, label)
    await notifyTelegram(msg).catch((e) => logger.error(`[MONTHLY-REPORT] Telegram failed: ${e?.message}`))
    logger.info(`[MONTHLY-REPORT] ${label}: müük ${report.sales.grandTotal} senti, kontroll ${report.control.ok ? "OK" : "FAIL"}`)
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e)
    logger.error(`[MONTHLY-REPORT] FAILED: ${m}`)
    await notifyTelegram(`📊❌ Kuu aruande koostamine KUKKUS (${label}): ${m}`).catch(() => {})
  } finally {
    await pg.end().catch(() => {})
  }
}

export const config = {
  name: "monthly-report",
  schedule: "0 6 1 * *", // iga kuu 1. kuupäeval 06:00 UTC (~08-09 Tallinn) → eelmise kuu aruanne
}
