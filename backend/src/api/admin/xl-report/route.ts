/**
 * GET /admin/xl-report?month=YYYY-MM  (või ?from=YYYY-MM-DD&to=YYYY-MM-DD)
 *
 * KUU ARUANNE — MÜÜK · TAGASTUSED · KAUBA SAATUS · OUTLET · NETO + KONTROLL-värav.
 * Aggregatsioon = buildMonthlyReport (ÜKS SSoT, HARD RULE #5 — sama kutsub cron-job).
 *
 * Vaikimisi = JOOKSEV kuu (Europe/Tallinn). Kuupäevad on Tallinna seina-aja piirid → UTC.
 * Auth: teenuskonto (actor_id). Read-only (EI võta stack-lukku — HARD RULE #9).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { buildMonthlyReport } from "../../../lib/xl-report.js"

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

// Tallinna seina-kellaaja offset (min) antud hetkel — DST-teadlik (Intl, mitte hardcode).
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

// Tallinna seina-aeg (y, m0-index, d, 00:00) → UTC instant.
function tallinnWallToUtc(y: number, m0: number, d: number): Date {
  const guess = Date.UTC(y, m0, d, 0, 0, 0)
  const offset = tallinnOffsetMinutes(new Date(guess))
  return new Date(guess - offset * 60000)
}

function tallinnYearMonth(date: Date): { y: number; m0: number } {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Tallinn",
    year: "numeric",
    month: "2-digit",
  })
  const p = Object.fromEntries(dtf.formatToParts(date).map((x) => [x.type, x.value])) as Record<string, string>
  return { y: +p.year, m0: +p.month - 1 }
}

export async function GET(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }

  const q = (req.query || {}) as Record<string, string>
  let from: Date
  let to: Date
  try {
    if (q.from && q.to) {
      const [fy, fm, fd] = q.from.split("-").map(Number)
      const [ty, tm, td] = q.to.split("-").map(Number)
      if (!fy || !fm || !fd || !ty || !tm || !td) throw new Error("vale kuupäev")
      from = tallinnWallToUtc(fy, fm - 1, fd)
      // "to" on kaasav päev → eksklusiivne piir = järgmine päev keskööl
      to = tallinnWallToUtc(ty, tm - 1, td + 1)
    } else if (q.month) {
      const [my, mm] = q.month.split("-").map(Number)
      if (!my || !mm) throw new Error("vale kuu (oodatud YYYY-MM)")
      from = tallinnWallToUtc(my, mm - 1, 1)
      to = tallinnWallToUtc(my, mm, 1)
    } else {
      // vaikimisi = jooksev kuu Tallinnas
      const { y, m0 } = tallinnYearMonth(new Date())
      from = tallinnWallToUtc(y, m0, 1)
      to = tallinnWallToUtc(y, m0 + 1, 1)
    }
  } catch (e) {
    res.status(400).json({ ok: false, error: e instanceof Error ? e.message : "vale periood" })
    return
  }

  const format = (q.format || "").toLowerCase()
  const query = req.scope.resolve("query") as any
  const pg = makeClient()
  try {
    await pg.connect()
    const report = await buildMonthlyReport({ from, to, query, pg })
    if (format === "csv" || format === "xlsx") {
      const { reportToCsv, reportToXlsx, reportFilename } = await import("../../../lib/xl-report-export.js")
      if (format === "csv") {
        const csv = reportToCsv(report)
        res.setHeader("content-type", "text/csv; charset=utf-8")
        res.setHeader("content-disposition", `attachment; filename="${reportFilename(report, "csv")}"`)
        res.send(csv)
        return
      }
      const buf = await reportToXlsx(report)
      res.setHeader(
        "content-type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      )
      res.setHeader("content-disposition", `attachment; filename="${reportFilename(report, "xlsx")}"`)
      res.send(buf)
      return
    }
    res.json({ ok: true, report })
  } catch (e) {
    res.status(502).json({ ok: false, error: e instanceof Error ? e.message : "aruande koostamine ebaõnnestus" })
  } finally {
    await pg.end().catch(() => {})
  }
}
