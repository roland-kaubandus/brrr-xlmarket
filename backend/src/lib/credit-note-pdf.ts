import PDFDocument from "pdfkit"
import type { CreditNoteData } from "./email.js"
import { computeCreditNoteTotals } from "./credit-note-totals.js"
import { resolveLocale, resolveBuyer, resolveInvoiceNumber, itemTitle, LABELS } from "./invoice-view.js"
import { CREDIT_LABELS, resolveCreditNoteNumber } from "./credit-note-view.js"
import { getPage } from "../modules/cms/db.js"
import { decimalMark } from "./locale-profile.js"

// KREEDITARVE PDF-manus (Tarmo A3 #4). Peegeldab arve-PDF-i (invoice-pdf.ts) — SAMA bränd/kujundus/
// müüja-rekvisiidid/jagatud vaade (HARD RULE #5) — AGA: pealkiri KREEDITARVE, viide originaalarvele,
// NEGATIIVSED summad, staatus "Tagastus vormistatud". pdfkit standard-font (Latin-1) → konteineri-ohutu.
// BEST-EFFORT: kukub → sendCreditNote saadab maili ILMA manuseta (kreeditarve-tekst on ka HTML-is).

const INK = "#1a1a2e"
const TEAL = "#0ea5a0"
const GREY = "#6b7280"
const LIGHT = "#9ca3af"
const LINE = "#e5e7eb"
const ROWLINE = "#f3f4f6"

const PAGE_W = 595.28
const PAGE_H = 841.89
const M = 40
const RIGHT = PAGE_W - M
const FOOTER_Y = PAGE_H - 54
const BODY_BOTTOM = FOOTER_Y - 18

const COL_PRODUCT_X = M
const COL_PRODUCT_W = 300
const COL_QTY_X = 345
const COL_QTY_W = 45
const COL_UNIT_X = 392
const COL_UNIT_W = 78
const COL_SUM_X = 474
const COL_SUM_W = RIGHT - COL_SUM_X

function sanitize(s: string | undefined | null): string {
  if (!s) return ""
  return String(s)
    .replace(/[Šš]/g, "s")
    .replace(/[Žž]/g, "z")
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/[−]/g, "-") // U+2212 miinus → ASCII "-" (Latin-1-ohutu)
    .replace(/…/g, "...")
    .replace(/€/g, "EUR")
    .replace(/ /g, " ")
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, "?")
}

function decMark(locale: string): string {
  return decimalMark(locale)
}

// Positiivne summa (nt ühikuhind) — kreeditarvel kuvatud magnituudina.
function fmt(amount: number, currency = "EUR", locale: string = "et"): string {
  return (Math.abs(amount) / 100).toFixed(2).replace(".", decMark(locale)) + " " + (currency || "EUR").toUpperCase()
}

// NEGATIIVNE summa (kreedit) — miinusmärgiga ASCII "-" ees.
function fmtNeg(amount: number, currency = "EUR", locale: string = "et"): string {
  const m = Math.abs(amount)
  if (m === 0) return fmt(0, currency, locale)
  return "-" + fmt(m, currency, locale)
}

function fmtDate(iso?: string): string {
  const d = iso ? new Date(iso) : new Date()
  if (isNaN(d.getTime())) return fmtDate()
  const p = (n: number) => String(n).padStart(2, "0")
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`
}

interface CompanyInfo {
  name: string
  reg: string
  vat: string
  address: string
  email: string
}

const COMPANY_FALLBACK: CompanyInfo = {
  name: "Roland Kaubandus OÜ",
  reg: "10327682",
  vat: "EE100217007",
  address: "Pärnu mnt 211, 11624 Tallinn",
  email: "info@xlmarket.ee",
}

async function loadCompany(ref: string): Promise<CompanyInfo> {
  try {
    const page = await getPage("global", "et")
    const c = (page?.content || {}) as Record<string, unknown>
    const s = (k: string) => (typeof c[k] === "string" ? (c[k] as string).trim() : "")
    const info: CompanyInfo = {
      name: s("company_name") || COMPANY_FALLBACK.name,
      reg: s("reg_number") || COMPANY_FALLBACK.reg,
      vat: s("vat_number") || COMPANY_FALLBACK.vat,
      address: s("address") || COMPANY_FALLBACK.address,
      email: s("email_info") || COMPANY_FALLBACK.email,
    }
    if (!page) {
      console.error(`[CREDIT-NOTE] HOIATUS: CMS global puudub DB-s — kasutan vaikeväärtusi (${ref})`)
    }
    return info
  } catch (e) {
    // SILENT-OK: CMS-lugemis-viga → vaikimisi müüja-rekvisiidid (COMPANY_FALLBACK), kreeditarve
    // VALMIB ikka õigete default-andmetega → EI ole andmekadu, ainult fallback-allikas.
    console.error(
      `[CREDIT-NOTE] HOIATUS: CMS global lugemine kukkus — kasutan vaikeväärtusi (${ref}): ${(e as Error)?.message || e}`
    )
    return COMPANY_FALLBACK
  }
}

export async function renderCreditNotePdf(cn: CreditNoteData): Promise<Buffer> {
  const order = cn.order
  const orderNum = order.display_id || order.id.slice(-8)
  const company = await loadCompany(`return=${cn.id}`)
  const t = computeCreditNoteTotals(cn)
  const cur = cn.currency_code
  const locale = resolveLocale(order)
  const L = LABELS[locale]
  const C = CREDIT_LABELS[locale]
  const buyer = resolveBuyer(order, locale)
  const creditNo = resolveCreditNoteNumber(cn.credit_note_number, cn.return_display_id, cn.id)
  const origInvoiceNo = resolveInvoiceNumber(order, orderNum)

  return new Promise<Buffer>((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: "A4", margin: M })
      const chunks: Buffer[] = []
      doc.on("data", (c: Buffer) => chunks.push(c))
      doc.on("end", () => resolve(Buffer.concat(chunks)))
      doc.on("error", reject)

      // ---------- PÄIS: wordmark (vasak) + KREEDITARVE-plokk (parem) ----------
      const topY = M
      doc.font("Helvetica-BoldOblique").fontSize(30).fillColor(INK)
      doc.text("XL", M, topY, { lineBreak: false })
      const xlW = doc.widthOfString("XL")
      doc.font("Helvetica-Oblique").fontSize(30).fillColor(TEAL)
      doc.text("market", M + xlW + 1, topY, { lineBreak: false })

      doc.font("Helvetica-Bold").fontSize(22).fillColor(INK)
      doc.text(C.creditNote, RIGHT - 240, topY, { width: 240, align: "right" })
      doc.font("Helvetica").fontSize(10).fillColor(GREY)
      doc.text(sanitize(`${C.creditNoteNo}: ${creditNo}`), RIGHT - 240, topY + 32, { width: 240, align: "right" })
      doc.text(sanitize(`${L.date}: ${fmtDate(cn.created_at)}`), RIGHT - 240, topY + 46, { width: 240, align: "right" })
      // Viide originaalarvele (number + kuupäev)
      doc.text(sanitize(C.refLine(origInvoiceNo, fmtDate(order.created_at))), RIGHT - 240, topY + 60, { width: 240, align: "right" })
      doc.fillColor(TEAL).text(sanitize(C.status), RIGHT - 240, topY + 74, { width: 240, align: "right" })

      let y = topY + 98
      doc.moveTo(M, y).lineTo(RIGHT, y).strokeColor(LINE).lineWidth(1).stroke()
      y += 16

      // ---------- MÜÜJA + OSTJA kõrvuti ----------
      const colLeftX = M
      const colRightX = M + 275
      const colW = 240
      const blockTop = y

      doc.font("Helvetica-Bold").fontSize(9).fillColor(LIGHT)
      doc.text(L.seller.toUpperCase(), colLeftX, blockTop, { width: colW })
      doc.font("Helvetica-Bold").fontSize(11).fillColor(INK)
      doc.text(sanitize(company.name), colLeftX, doc.y + 2, { width: colW })
      doc.font("Helvetica").fontSize(9).fillColor(GREY)
      doc.text(sanitize(`${L.regNr}: ${company.reg}   ${L.vat}: ${company.vat}`), colLeftX, doc.y + 1, { width: colW })
      doc.text(sanitize(company.address), colLeftX, doc.y + 1, { width: colW })
      doc.text(sanitize(company.email), colLeftX, doc.y + 1, { width: colW })
      const leftEnd = doc.y

      doc.font("Helvetica-Bold").fontSize(9).fillColor(LIGHT)
      doc.text(L.buyer.toUpperCase(), colRightX, blockTop, { width: colW })
      doc.font("Helvetica-Bold").fontSize(11).fillColor(INK)
      doc.text(sanitize(buyer.name), colRightX, doc.y + 2, { width: colW })
      doc.font("Helvetica").fontSize(9).fillColor(GREY)
      if (buyer.regLine) doc.text(sanitize(buyer.regLine), colRightX, doc.y + 1, { width: colW })
      for (const ln of buyer.lines) doc.text(sanitize(ln), colRightX, doc.y + 1, { width: colW })
      if (buyer.email) doc.text(sanitize(buyer.email), colRightX, doc.y + 1, { width: colW })
      if (buyer.phone) doc.text(sanitize(`${L.phone}: ${buyer.phone}`), colRightX, doc.y + 1, { width: colW })
      const rightEnd = doc.y

      y = Math.max(leftEnd, rightEnd) + 20

      // ---------- TAGASTATUD TOODETE TABEL ----------
      const drawTableHeader = (yy: number): number => {
        doc.rect(M, yy, RIGHT - M, 22).fill(INK)
        doc.font("Helvetica-Bold").fontSize(9).fillColor("#ffffff")
        const ty = yy + 7
        doc.text(L.colProduct, COL_PRODUCT_X + 6, ty, { width: COL_PRODUCT_W - 6 })
        doc.text(L.colQty, COL_QTY_X, ty, { width: COL_QTY_W, align: "center" })
        doc.text(L.colUnit, COL_UNIT_X, ty, { width: COL_UNIT_W, align: "right" })
        doc.text(L.colSum, COL_SUM_X, ty, { width: COL_SUM_W - 6, align: "right" })
        return yy + 22
      }

      y = drawTableHeader(y)

      doc.font("Helvetica").fontSize(9.5).fillColor("#374151")
      for (const it of cn.items || []) {
        const title = sanitize(itemTitle(it, locale))
        const lineGross = it.total ?? it.unit_price * it.quantity
        const unit = it.unit_price
        const titleH = doc.heightOfString(title, { width: COL_PRODUCT_W - 12 })
        const rowH = Math.max(18, titleH + 8)

        if (y + rowH > BODY_BOTTOM) {
          doc.addPage()
          y = M
          y = drawTableHeader(y)
          doc.font("Helvetica").fontSize(9.5).fillColor("#374151")
        }

        const cy = y + 4
        doc.fillColor("#374151")
        doc.text(title, COL_PRODUCT_X + 6, cy, { width: COL_PRODUCT_W - 12 })
        doc.text(`-${it.quantity}`, COL_QTY_X, cy, { width: COL_QTY_W, align: "center" })
        doc.text(fmt(unit, it.currency_code || cur, locale), COL_UNIT_X, cy, { width: COL_UNIT_W, align: "right" })
        doc.text(fmtNeg(lineGross, it.currency_code || cur, locale), COL_SUM_X, cy, { width: COL_SUM_W - 6, align: "right" })

        y += rowH
        doc.moveTo(M, y).lineTo(RIGHT, y).strokeColor(ROWLINE).lineWidth(0.5).stroke()
      }

      doc.font("Helvetica").fontSize(8).fillColor(LIGHT)
      doc.text(sanitize(C.returnedNote), M, y + 5, { width: COL_PRODUCT_W + 60 })

      // ---------- SUMMAD (paremal, negatiivsed) ----------
      y += 18
      const totalsLabelX = 300
      const totalsLabelW = 150
      const totalsValX = 455
      const totalsValW = RIGHT - totalsValX
      const totalRow = (label: string, value: string, bold = false, color = GREY) => {
        doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(bold ? 12 : 10).fillColor(color)
        doc.text(sanitize(label), totalsLabelX, y, { width: totalsLabelW, align: "right" })
        doc.text(sanitize(value), totalsValX, y, { width: totalsValW, align: "right" })
        y += bold ? 20 : 15
      }

      totalRow(`${L.subtotal}:`, fmtNeg(t.itemsGross, cur, locale))
      if (t.shippingGross) totalRow(`${L.shipping}:`, fmtNeg(t.shippingGross, cur, locale))
      y += 2
      doc.moveTo(totalsLabelX, y).lineTo(RIGHT, y).strokeColor(LINE).lineWidth(1).stroke()
      y += 6
      totalRow(`${C.creditTotal}:`, fmtNeg(t.grandTotal, cur, locale), true, INK)
      // KM-kokkuvõte (KMS § 37) — read negatiivsed.
      if (t.vat) {
        y += 8
        doc.font("Helvetica-Bold").fontSize(7.5).fillColor(LIGHT)
        doc.text(sanitize(L.vatSummaryTitle.toUpperCase()), totalsLabelX, y, {
          width: totalsValW + (totalsValX - totalsLabelX),
          align: "right",
          characterSpacing: 0.5,
        })
        y += 12
        totalRow(`${L.netAmount}:`, fmtNeg(t.net, cur, locale))
        totalRow(`${L.vatAmount(t.vatRate)}:`, fmtNeg(t.vat, cur, locale))
        totalRow(`${L.grandTotal}:`, fmtNeg(t.grandTotal, cur, locale))
      }

      // ---------- JALUS (ettevõtte andmed, CMS global SSoT) ----------
      doc.moveTo(M, FOOTER_Y - 10).lineTo(RIGHT, FOOTER_Y - 10).strokeColor(LINE).lineWidth(0.5).stroke()
      doc.font("Helvetica").fontSize(8).fillColor(LIGHT)
      const footer = `${company.name}  ·  ${L.regNr}: ${company.reg}  ·  ${L.vat}: ${company.vat}  ·  ${company.address}  ·  ${company.email}  ·  xlmarket.ee`
      doc.text(sanitize(footer), M, FOOTER_Y, { width: RIGHT - M, align: "center" })

      doc.end()
    } catch (e) {
      reject(e)
    }
  })
}
