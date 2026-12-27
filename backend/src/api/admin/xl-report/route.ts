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

    // ── RAAMATUPIDAJA eksport (müügiraamat + osturaamat + KM + tagastused + PDF-ZIP) ──
    if (format === "accountant") {
      const { buildAccountantLedger } = await import("../../../lib/xl-accountant-ledger.js")
      const { buildAccountantZip, accountantFilename } = await import("../../../lib/xl-accountant-export.js")
      const ledger = await buildAccountantLedger({ from, to, query, pg })

      // PDF-id (best-effort per dokument — üks kukkumine EI nurja kogu eksporti; logi + jätka).
      const { renderInvoicePdf } = await import("../../../lib/invoice-pdf.js")
      const { renderCreditNotePdf } = await import("../../../lib/credit-note-pdf.js")
      const { loadCreditNoteParts } = await import("../../../lib/credit-note-issue.js")
      const { resolveInvoiceNumber } = await import("../../../lib/invoice-view.js")

      const invoicePdfs: { name: string; buf: Buffer }[] = []
      const creditPdfs: { name: string; buf: Buffer }[] = []

      // Arved — too tellimus-objektid (ORDER_FIELDS) uuesti id järgi, mappi ET-tootenimi liinile.
      if (ledger.invoiceOrderIds.length) {
        const { data: invOrders } = await query.graph({
          entity: "order",
          fields: [
            "id", "display_id", "created_at", "email", "total", "subtotal",
            "shipping_total", "tax_total", "currency_code", "metadata",
            "items.*", "items.product.metadata", "billing_address.*", "shipping_address.*",
          ],
          filters: { id: ledger.invoiceOrderIds },
        })
        for (const o of invOrders || []) {
          try {
            for (const it of (o as any).items || []) {
              const et = it?.product?.metadata?.title_et
              if (!it.title_et && typeof et === "string" && et.trim()) it.title_et = et.trim()
            }
            const orderNum = (o as any).display_id ?? (o as any).id
            const docNo = resolveInvoiceNumber(o as any, orderNum)
            const buf = await renderInvoicePdf(o as any, orderNum)
            const slug = docNo.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || String(orderNum)
            invoicePdfs.push({ name: `arve-${slug}.pdf`, buf })
          } catch (e) {
            console.error(`[ACCOUNTANT] arve-PDF kukkus order=${(o as any).id}:`, (e as Error)?.message)
          }
        }
      }

      // Kreeditarved — loadCreditNoteParts (SSoT) → renderCreditNotePdf olemasoleva numbriga.
      for (const cn of ledger.creditNoteReturnIds) {
        try {
          const parts = await loadCreditNoteParts(query, { orderId: cn.orderId, returnId: cn.returnId })
          if (!parts.ok) {
            console.error(`[ACCOUNTANT] kreeditarve-osad puuduvad return=${cn.returnId}: ${parts.reason}`)
            continue
          }
          const { ret, order: o, items, vatRate } = parts
          const cnData = {
            id: ret.id,
            credit_note_number: cn.number,
            ...(ret.display_id != null ? { return_display_id: ret.display_id } : {}),
            created_at: ret.received_at || ret.created_at || new Date().toISOString(),
            currency_code: o.currency_code,
            items,
            ...(typeof ret.refund_amount === "number" ? { refund_amount: ret.refund_amount } : {}),
            vat_rate: vatRate,
            order: o,
          }
          const buf = await renderCreditNotePdf(cnData as any)
          const slug = cn.number.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || cn.returnId
          creditPdfs.push({ name: `kreeditarve-${slug}.pdf`, buf })
        } catch (e) {
          console.error(`[ACCOUNTANT] kreeditarve-PDF kukkus return=${cn.returnId}:`, (e as Error)?.message)
        }
      }

      const zip = await buildAccountantZip(ledger, { invoices: invoicePdfs, creditNotes: creditPdfs })
      res.setHeader("content-type", "application/zip")
      res.setHeader("content-disposition", `attachment; filename="${accountantFilename(ledger, "zip")}"`)
      res.send(zip)
      return
    }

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
