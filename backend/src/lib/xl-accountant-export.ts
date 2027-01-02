/**
 * xl-accountant-export.ts — RAAMATUPIDAJA eksport (XLSX 4 lehte + ZIP PDF-idega).
 *
 * Võtab buildAccountantLedger() väljundi (SSoT) ja vormindab:
 *  - XLSX: Müügiraamat · Osturaamat · KM-kokkuvõte · Tagastused (üks fail, neli lehte).
 *  - ZIP: XLSX + arved/*.pdf + kreeditarved/*.pdf (route renderdab PDF-id, annab siia bufferitena).
 *
 * KÕIK summad sentides → €-ks siin (koma-kümnend, HARD RULE #14 admin=ET).
 * exceljs + jszip imporditakse AINULT siin (lazy) → JSON-route ei lae teeke.
 */
import type { AccountantLedger, SalesRow } from "./xl-accountant-ledger.js"
import { monthLabel } from "./xl-report-export.js"
import { activeSite } from "./site-profile.js"

function eur(cents: number): number {
  return Math.round(cents) / 100
}

export function accountantFilename(ledger: AccountantLedger, ext: string): string {
  const d = new Date(ledger.from)
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: activeSite().timezone, year: "numeric", month: "2-digit" })
      .formatToParts(d)
      .map((x) => [x.type, x.value])
  ) as Record<string, string>
  return `xl-raamatupidaja-${p.year}-${p.month}.${ext}`
}

function etDate(iso: string): string {
  // Tallinna kuupäev DD.MM.YYYY (raamatupidaja-formaat)
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: activeSite().timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value])
  ) as Record<string, string>
  return `${p.day}.${p.month}.${p.year}`
}

// ── XLSX (exceljs, 4 lehte) ──────────────────────────────────────────────────
export async function ledgerToXlsx(ledger: AccountantLedger): Promise<Buffer> {
  const ExcelJS = (await import("exceljs")).default
  const wb = new ExcelJS.Workbook()
  wb.creator = "XL Admin"
  wb.created = new Date()
  const C = ledger.currency
  const money = '#,##0.00" ' + C + '"'
  const label = monthLabel(ledger.from)

  // ── Müügiraamat ──
  const s1 = wb.addWorksheet("Müügiraamat")
  s1.addRow([`Müügiraamat — ${label}`]).font = { bold: true, size: 14 }
  s1.addRow([])
  const h1 = s1.addRow([
    "Dok. nr",
    "Kuupäev",
    "Liik",
    "Klient",
    "KMKR",
    "Tellimus",
    "Viide algarvele",
    "Neto (KM-ta)",
    "KM %",
    "KM",
    "Kokku (KM-ga)",
  ])
  h1.font = { bold: true }
  const typeLabel = (t: SalesRow["type"]) => (t === "arve" ? "Arve" : "Kreeditarve")
  for (const r of ledger.sales) {
    const row = s1.addRow([
      r.docNo,
      etDate(r.date),
      typeLabel(r.type),
      r.customer,
      r.vatId || "",
      r.orderNo != null ? `#${r.orderNo}` : "",
      r.refDoc || "",
      eur(r.netCents),
      r.vatRate / 100,
      eur(r.vatCents),
      eur(r.grossCents),
    ])
    row.getCell(8).numFmt = money
    row.getCell(9).numFmt = "0%"
    row.getCell(10).numFmt = money
    row.getCell(11).numFmt = money
  }
  s1.addRow([])
  const t1 = s1.addRow([
    "KOKKU",
    "",
    "",
    "",
    "",
    "",
    "",
    eur(ledger.totals.salesNetCents - ledger.totals.creditNetCents),
    "",
    eur(ledger.totals.salesVatCents - ledger.totals.creditVatCents),
    eur(ledger.totals.salesGrossCents - ledger.totals.creditGrossCents),
  ])
  t1.font = { bold: true }
  ;[8, 10, 11].forEach((c) => (t1.getCell(c).numFmt = money))
  s1.getColumn(1).width = 14
  s1.getColumn(2).width = 12
  s1.getColumn(3).width = 12
  s1.getColumn(4).width = 32
  s1.getColumn(5).width = 16
  ;[6, 7].forEach((c) => (s1.getColumn(c).width = 14))
  ;[8, 10, 11].forEach((c) => (s1.getColumn(c).width = 16))
  s1.getColumn(9).width = 8

  // ── Osturaamat ──
  const s2 = wb.addWorksheet("Osturaamat")
  s2.addRow([`Osturaamat — ${label}`]).font = { bold: true, size: 14 }
  s2.addRow([])
  const h2 = s2.addRow([
    "Tarnija",
    "Tarnija KMKR",
    "Dok. nr",
    "Tarnija tell. nr",
    "Kuupäev",
    "Meie tellimus",
    "Kaup (KM-ta)",
    "Tarne (KM-ta)",
    "Kokku",
    "KM-märge",
    "Liik",
    "Valuuta",
    "Orig. kaup",
    "Orig. tarne",
    "Kurss",
  ])
  h2.font = { bold: true }
  const origAmt = (c?: number) => (c == null ? "" : (c / 100).toFixed(2))
  for (const r of ledger.purchases) {
    const row = s2.addRow([
      r.supplier,
      r.supplierVatId || "",
      r.invoiceNo,
      r.supplierOrderNo || "",
      etDate(r.date),
      r.orderNo != null ? `#${r.orderNo}` : "",
      eur(r.netCents),
      eur(r.shippingCents),
      eur(r.totalCents),
      r.reverseCharge
        ? `0% pöördmaks (ühendusesisene soetamine) — ostja KMKR ${ledger.buyerVatId || "—"}`
        : "",
      r.docType === "kreedit" ? "Kreeditarve" : "Arve",
      r.currency || "EUR",
      origAmt(r.netOriginalCents),
      origAmt(r.shippingOriginalCents),
      r.fxRate != null ? r.fxRate : "",
    ])
    ;[7, 8, 9].forEach((c) => (row.getCell(c).numFmt = money))
  }
  s2.addRow([])
  const t2 = s2.addRow([
    "KOKKU",
    "",
    "",
    "",
    "",
    "",
    eur(ledger.totals.purchaseNetCents),
    eur(ledger.totals.purchaseShippingCents),
    eur(ledger.totals.purchaseNetCents + ledger.totals.purchaseShippingCents),
    "",
  ])
  t2.font = { bold: true }
  ;[7, 8, 9].forEach((c) => (t2.getCell(c).numFmt = money))
  if (ledger.fxNote) {
    s2.addRow([])
    const note = s2.addRow([ledger.fxNote])
    note.font = { italic: true, size: 10 }
  }
  s2.getColumn(1).width = 20
  s2.getColumn(2).width = 16
  s2.getColumn(3).width = 16
  s2.getColumn(4).width = 16
  s2.getColumn(5).width = 12
  s2.getColumn(6).width = 14
  ;[7, 8, 9].forEach((c) => (s2.getColumn(c).width = 15))
  s2.getColumn(10).width = 58
  ;[11, 12].forEach((c) => (s2.getColumn(c).width = 12))
  ;[13, 14, 15].forEach((c) => (s2.getColumn(c).width = 12))

  // ── KM-kokkuvõte ──
  const s3 = wb.addWorksheet("KM-kokkuvõte")
  s3.addRow([`Käibemaksu kokkuvõte — ${label}`]).font = { bold: true, size: 14 }
  s3.addRow([])
  const h3 = s3.addRow(["Kirje", "KM %", "Neto (KM-ta)", "KM", "Kokku"])
  h3.font = { bold: true }
  for (const v of ledger.vatSummary) {
    const row = s3.addRow([v.label, v.rate / 100, eur(v.netCents), eur(v.vatCents), eur(v.grossCents)])
    row.getCell(2).numFmt = "0%"
    ;[3, 4, 5].forEach((c) => (row.getCell(c).numFmt = money))
  }
  s3.getColumn(1).width = 54
  s3.getColumn(2).width = 8
  ;[3, 4, 5].forEach((c) => (s3.getColumn(c).width = 16))

  // ── Tagastused ──
  const s4 = wb.addWorksheet("Tagastused")
  s4.addRow([`Raha tagastused — ${label}`]).font = { bold: true, size: 14 }
  s4.addRow([])
  const h4 = s4.addRow(["Kuupäev", "Tellimus", "Summa", "Viis", "Seis", "Lahendatud"])
  h4.font = { bold: true }
  const methodLabel = (m: string) => (m === "bank_transfer" ? "Pangaülekanne (käsitsi)" : "Montonio")
  const statusLabel = (s: string) =>
    s === "confirmed" ? "Tehtud" : s === "pending" ? "Ootel" : s === "failed" ? "Ebaõnnestunud" : s
  for (const r of ledger.refunds) {
    const row = s4.addRow([
      etDate(r.date),
      r.orderNo != null ? `#${r.orderNo}` : "",
      eur(r.amountCents),
      methodLabel(r.method),
      statusLabel(r.status),
      r.resolvedAt ? etDate(r.resolvedAt) : "",
    ])
    row.getCell(3).numFmt = money
  }
  s4.addRow([])
  const t4 = s4.addRow(["KOKKU (tehtud)", "", eur(ledger.totals.refundConfirmedCents), "", "", ""])
  t4.font = { bold: true }
  t4.getCell(3).numFmt = money
  s4.getColumn(1).width = 12
  s4.getColumn(2).width = 12
  s4.getColumn(3).width = 15
  s4.getColumn(4).width = 24
  s4.getColumn(5).width = 15
  s4.getColumn(6).width = 12

  const buf = await wb.xlsx.writeBuffer()
  return Buffer.from(buf)
}

export interface PdfEntry {
  name: string // failinimi ZIP-is (nt "arve-XL-2026-0001.pdf")
  buf: Buffer
}

// ── ZIP (jszip): XLSX + arved/ + kreeditarved/ ───────────────────────────────
export async function buildAccountantZip(
  ledger: AccountantLedger,
  pdfs: { invoices: PdfEntry[]; creditNotes: PdfEntry[] }
): Promise<Buffer> {
  const JSZip = (await import("jszip")).default
  const zip = new JSZip()
  const xlsx = await ledgerToXlsx(ledger)
  zip.file(accountantFilename(ledger, "xlsx"), xlsx)
  if (pdfs.invoices.length) {
    const arved = zip.folder("arved")!
    for (const p of pdfs.invoices) arved.file(p.name, p.buf)
  }
  if (pdfs.creditNotes.length) {
    const kreedit = zip.folder("kreeditarved")!
    for (const p of pdfs.creditNotes) kreedit.file(p.name, p.buf)
  }
  const buf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })
  return buf as Buffer
}
