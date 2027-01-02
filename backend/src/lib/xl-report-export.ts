/**
 * xl-report-export.ts — KUU ARUANDE eksport (CSV + Excel).
 *
 * Võtab buildMonthlyReport() väljundi (sama SSoT) ja vormindab Tarmo jaoks:
 *  - CSV: Eesti Excel (eraldaja ';', koma-kümnend) — avaneb topeltklõpsuga õigesti.
 *  - XLSX: exceljs, üks leht sektsiooni kohta.
 *
 * KÕIK summad tulevad sentides → €-ks siin (koma-kümnend, HARD RULE #14 admin=ET).
 * exceljs imporditakse AINULT siin (mitte xl-report.ts-s) → JSON-route ei lae teeki.
 */
import type { MonthlyReport } from "./xl-report.js"
import { activeSite } from "./site-profile.js"

const DISP_ET: Record<string, string> = {
  restock: "Müüki tagasi",
  outlet: "Outlet",
  remont: "Remont",
  praak: "Praak (mahakanne)",
  tarnijale: "Tarnijale",
  "määramata": "Määramata",
}
const REASON_ET: Record<string, string> = {
  taganemine: "Taganemine (14p)",
  defekt: "Defekt",
  transpordikahjustus: "Transpordikahjustus",
  vale_toode: "Vale toode",
  ei_sobinud: "Ei sobinud",
  muu: "Muu",
  puudub: "Põhjus puudub",
}

function eur(cents: number): number {
  return Math.round(cents) / 100
}
function eurStr(cents: number): string {
  return eur(cents).toFixed(2).replace(".", ",")
}
function pct(n: number): string {
  return `${String(n).replace(".", ",")}%`
}

export function monthLabel(fromIso: string): string {
  const months = [
    "jaanuar", "veebruar", "märts", "aprill", "mai", "juuni",
    "juuli", "august", "september", "oktoober", "november", "detsember",
  ]
  // period.from on UTC instant kuu algusest Tallinnas → kuu nime jaoks loeme Tallinna kuu
  const d = new Date(fromIso)
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: activeSite().timezone, year: "numeric", month: "2-digit" })
      .formatToParts(d)
      .map((x) => [x.type, x.value])
  ) as Record<string, string>
  return `${months[+p.month - 1]} ${p.year}`
}

export function reportFilename(r: MonthlyReport, ext: string): string {
  const d = new Date(r.period.from)
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: activeSite().timezone, year: "numeric", month: "2-digit" })
      .formatToParts(d)
      .map((x) => [x.type, x.value])
  ) as Record<string, string>
  return `xl-aruanne-${p.year}-${p.month}.${ext}`
}

// ── CSV (Eesti Excel: ';' eraldaja) ────────────────────────────────────────
export function reportToCsv(r: MonthlyReport): string {
  const rows: string[][] = []
  const push = (...cols: (string | number)[]) => rows.push(cols.map((c) => String(c)))
  const C = r.currency

  push(`XL kuu aruanne — ${monthLabel(r.period.from)}`)
  push(`Valuuta`, C)
  push()

  push("MÜÜK")
  push("Tellimusi", r.sales.orders)
  push("Kaubad (KM-ga)", eurStr(r.sales.itemsGross))
  push("Tarne (KM-ga)", eurStr(r.sales.shippingGross))
  push("Kokku (KM-ga)", eurStr(r.sales.grandTotal))
  push("KM-ta (neto)", eurStr(r.sales.net))
  push(`KM (${r.sales.vatRate}%)`, eurStr(r.sales.vat))
  push("Ostuhind (neto)", eurStr(r.sales.cogs))
  push("  sh oma laost (tegelik kaalutud keskm.)", eurStr(r.sales.cogsOwnActual))
  push("  sh oma laost (ühikuid)", r.sales.cogsOwnUnits)
  push("Marginaal €", eurStr(r.sales.marginEur))
  push("Marginaal %", pct(r.sales.marginPct))
  push("Kuluread (feed/arve/hinnang)", `${r.sales.costSource.feed}/${r.sales.costSource.invoice}/${r.sales.costSource.estimated}`)
  push()

  push("TAGASTUSED")
  push("Tagastusi", r.returns.count)
  push("Väärtus (KM-ga)", eurStr(r.returns.valueGross))
  push("% müügist", pct(r.returns.pctOfSales))
  push("Kreeditarveid", r.returns.creditNotes)
  push("Raha tagastatud", eurStr(r.returns.refunded))
  push("Raha ootel", eurStr(r.returns.refundPending))
  push("Raha ebaõnnestunud", eurStr(r.returns.refundFailed))
  push()
  push("Põhjus", "Tk")
  for (const x of r.returns.reasons) push(REASON_ET[x.code] || x.code, x.count)
  push()

  push("KAUBA SAATUS (tagastatud kauba dispositsioon)")
  push("Saatus", "Tagastusi", "Tk", "Ostuhind €")
  for (const d of r.dispositions.rows) push(DISP_ET[d.code] || d.code, d.returns, d.tk, eurStr(d.costNet))
  push()

  push("OUTLET")
  push("Paigutatud (tk)", r.outlet.placements)
  push("Algne ostuhind", eurStr(r.outlet.originalCost))
  push("Edasimüügi tulu", r.outlet.resaleRevenue == null ? "— (tabel puudub)" : eurStr(r.outlet.resaleRevenue))
  if (r.outlet.resaleRevenue != null) {
    push("Müüdud Outlet-ühikuid (tk)", r.outlet.resaleCount)
    push("Müüdud ühikute ostuhind", eurStr(r.outlet.resaleCogs))
  }
  push()

  push("LAO JÄÄKVÄÄRTUS (hetkeseis — bilansi-rida, EI ole neto-tulemuses)")
  push("Väärtus (soetushind, KM-ta)", eurStr(r.inventory.valueNet))
  push("Ühikuid laos", r.inventory.units)
  push("SKU-sid (kogus > 0)", r.inventory.skus)
  push()

  push("NETO (neto müük − neto ostuhind − praak − tagastuse tarnekulu + kliendi tarnetasu − tarnija tarnekulu)")
  push("Kaupade neto müük", eurStr(r.net.goodsNet))
  push("− Kreeditarved (KM-ta)", eurStr(r.net.creditNet))
  push("= Neto müük", eurStr(r.net.netSales))
  push("Ostuhind (COGS)", eurStr(r.net.cogs))
  push("− Tagasitulnud kauba ostuhind", eurStr(r.net.returnedGoodsCost))
  push("= Neto ostuhind", eurStr(r.net.netCogs))
  push("− Praak (mahakanne)", eurStr(r.net.writeOff))
  push("− Tagastuse tarnekulu", eurStr(r.net.returnShipping))
  push("+ Kliendi tarnetasu (tulu, KM-ta)", eurStr(r.net.shippingRevenueNet))
  push(
    r.net.supplierShippingEstimated > 0 ? "− Tarnija tarnekulu (sh ≈ hinnang)" : "− Tarnija tarnekulu (✓ arve)",
    eurStr(r.net.supplierShippingCost)
  )
  push("= NETO", eurStr(r.net.total))
  push()

  const ctrlLabel =
    r.control.status === "green"
      ? "roheline"
      : r.control.status === "yellow"
        ? `kollane — ${r.control.warnings.length} hoiatust`
        : `punane — ${r.control.problems.length} probleemi`
  push("KONTROLL", ctrlLabel)
  for (const i of r.control.problems) push("probleem", i)
  for (const i of r.control.warnings) push("hoiatus", i)

  // Escape: väljad jutumärkidesse kui sisaldavad ';' või '"' või reavahetust.
  const esc = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  return "\uFEFF" + rows.map((r) => r.map(esc).join(";")).join("\r\n")
}

// ── XLSX (exceljs) ──────────────────────────────────────────────────────────
export async function reportToXlsx(r: MonthlyReport): Promise<Buffer> {
  const ExcelJS = (await import("exceljs")).default
  const wb = new ExcelJS.Workbook()
  wb.creator = "XL Admin"
  wb.created = new Date()
  const C = r.currency
  const money = '#,##0.00" ' + C + '"'

  const money2 = (ws: any, row: any[], label: string, cents: number) => {
    const rr = ws.addRow([label, eur(cents)])
    rr.getCell(2).numFmt = money
  }

  // Müük
  const s1 = wb.addWorksheet("Müük")
  s1.addRow([`XL kuu aruanne — ${monthLabel(r.period.from)}`]).font = { bold: true, size: 14 }
  s1.addRow([])
  s1.addRow(["Tellimusi", r.sales.orders])
  money2(s1, [], "Kaubad (KM-ga)", r.sales.itemsGross)
  money2(s1, [], "Tarne (KM-ga)", r.sales.shippingGross)
  money2(s1, [], "Kokku (KM-ga)", r.sales.grandTotal)
  money2(s1, [], "KM-ta (neto)", r.sales.net)
  money2(s1, [], `KM (${r.sales.vatRate}%)`, r.sales.vat)
  money2(s1, [], "Ostuhind (neto)", r.sales.cogs)
  money2(s1, [], "  sh oma laost (tegelik kaalutud keskm.)", r.sales.cogsOwnActual)
  s1.addRow(["  sh oma laost (ühikuid)", r.sales.cogsOwnUnits])
  money2(s1, [], "Marginaal €", r.sales.marginEur)
  s1.addRow(["Marginaal %", r.sales.marginPct / 100]).getCell(2).numFmt = "0.0%"
  s1.addRow(["Kuluread feed/arve/hinnang", `${r.sales.costSource.feed}/${r.sales.costSource.invoice}/${r.sales.costSource.estimated}`])
  s1.getColumn(1).width = 28
  s1.getColumn(2).width = 18

  // Tagastused
  const s2 = wb.addWorksheet("Tagastused")
  s2.addRow(["Tagastusi", r.returns.count])
  money2(s2, [], "Väärtus (KM-ga)", r.returns.valueGross)
  s2.addRow(["% müügist", r.returns.pctOfSales / 100]).getCell(2).numFmt = "0.0%"
  s2.addRow(["Kreeditarveid", r.returns.creditNotes])
  money2(s2, [], "Raha tagastatud", r.returns.refunded)
  money2(s2, [], "Raha ootel", r.returns.refundPending)
  money2(s2, [], "Raha ebaõnnestunud", r.returns.refundFailed)
  s2.addRow([])
  const h2 = s2.addRow(["Põhjus", "Tk"])
  h2.font = { bold: true }
  for (const x of r.returns.reasons) s2.addRow([REASON_ET[x.code] || x.code, x.count])
  s2.getColumn(1).width = 28
  s2.getColumn(2).width = 16

  // Kauba saatus
  const s3 = wb.addWorksheet("Kauba saatus")
  const h3 = s3.addRow(["Saatus", "Tagastusi", "Tk", "Ostuhind €"])
  h3.font = { bold: true }
  for (const d of r.dispositions.rows) {
    const row = s3.addRow([DISP_ET[d.code] || d.code, d.returns, d.tk, eur(d.costNet)])
    row.getCell(4).numFmt = money
  }
  s3.getColumn(1).width = 22
  ;[2, 3, 4].forEach((c) => (s3.getColumn(c).width = 14))

  // Outlet
  const s4 = wb.addWorksheet("Outlet")
  s4.addRow(["Paigutatud (tk)", r.outlet.placements])
  money2(s4, [], "Algne ostuhind", r.outlet.originalCost)
  s4.addRow(["Edasimüügi tulu", r.outlet.resaleRevenue == null ? "— (tabel puudub)" : eur(r.outlet.resaleRevenue)])
  if (r.outlet.resaleRevenue != null) {
    s4.addRow(["Müüdud Outlet-ühikuid (tk)", r.outlet.resaleCount])
    money2(s4, [], "Müüdud ühikute ostuhind", r.outlet.resaleCogs)
  }
  s4.getColumn(1).width = 22
  s4.getColumn(2).width = 18

  // Lao jääkväärtus (hetkeseis — bilansi-rida, EI ole neto-tulemuses)
  const sInv = wb.addWorksheet("Lao jääkväärtus")
  money2(sInv, [], "Väärtus (soetushind, KM-ta)", r.inventory.valueNet)
  sInv.addRow(["Ühikuid laos", r.inventory.units])
  sInv.addRow(["SKU-sid (kogus > 0)", r.inventory.skus])
  sInv.addRow(["Seis", "hetkeseis (xl_stock_cost)"])
  sInv.getColumn(1).width = 30
  sInv.getColumn(2).width = 24

  // Neto — valem lahti (neto müük − neto ostuhind − praak − tagastuse tarnekulu)
  const s5 = wb.addWorksheet("Neto")
  money2(s5, [], "Kaupade neto müük", r.net.goodsNet)
  money2(s5, [], "− Kreeditarved (KM-ta)", r.net.creditNet)
  money2(s5, [], "= Neto müük", r.net.netSales)
  money2(s5, [], "Ostuhind (COGS)", r.net.cogs)
  money2(s5, [], "− Tagasitulnud kauba ostuhind", r.net.returnedGoodsCost)
  money2(s5, [], "= Neto ostuhind", r.net.netCogs)
  money2(s5, [], "− Praak (mahakanne)", r.net.writeOff)
  money2(s5, [], "− Tagastuse tarnekulu", r.net.returnShipping)
  money2(s5, [], "+ Kliendi tarnetasu (tulu, KM-ta)", r.net.shippingRevenueNet)
  money2(
    s5,
    [],
    r.net.supplierShippingEstimated > 0 ? "− Tarnija tarnekulu (sh ≈ hinnang)" : "− Tarnija tarnekulu (✓ arve)",
    r.net.supplierShippingCost
  )
  const tot = s5.addRow(["= NETO", eur(r.net.total)])
  tot.font = { bold: true }
  tot.getCell(2).numFmt = money
  s5.getColumn(1).width = 30
  s5.getColumn(2).width = 18

  // Kontroll
  const s6 = wb.addWorksheet("Kontroll")
  const s6Label =
    r.control.status === "green"
      ? "roheline"
      : r.control.status === "yellow"
        ? `kollane — ${r.control.warnings.length} hoiatust`
        : `punane — ${r.control.problems.length} probleemi`
  s6.addRow(["Seis", s6Label])
  for (const i of r.control.problems) s6.addRow(["probleem", i])
  for (const i of r.control.warnings) s6.addRow(["hoiatus", i])
  s6.getColumn(1).width = 16
  s6.getColumn(2).width = 80

  const buf = await wb.xlsx.writeBuffer()
  return Buffer.from(buf)
}
