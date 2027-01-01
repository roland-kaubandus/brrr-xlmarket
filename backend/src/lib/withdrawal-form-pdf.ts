import PDFDocument from "pdfkit"
import type { OrderData } from "./email.js"
import { resolveLocale, resolveBuyer, type InvoiceLocale } from "./invoice-view.js"
import { getCompanyInfo } from "./company-info.js"
import { registerPdfFonts, sanitizePdf as sanitize } from "./pdf-font.js"

// Taganemisavalduse TÜÜPVORM (VÕS § 56 lg 2¹ / tarbijaõiguste direktiiv 2011/83/EL I lisa B).
// Manustatakse ERAISIKU tellimuse-kinnituskirjale (äriklient = B2B kesktee, seadusjärgset
// taganemisõigust EI ole → vormi EI manustata; vt email.ts sendOrderConfirmation).
//
// Müüja rekvisiidid = getCompanyInfo SSoT (sama allikas mis arve/kreeditarve). Tekst per-locale
// WITHDRAWAL_LABELS sõnastikust (HARD RULE #14 — uus keel = uus võti, 0 koodi-ternaari).
//
// Font = Noto Sans (pdf-font.ts SSoT — Latin Ext + kürillits, HARD RULE #14: üks font kõigile keeltele).
// sanitize = pdf-font.ts sanitizePdf (eemaldab ainult kuvamatud kontroll/zero-width märgid, EI Latin-1-clamp).
// BEST-EFFORT: kukub → kinnituskiri läheb ILMA manuseta (link kirjas on niikuinii olemas).

const INK = "#1a1a2e"
const TEAL = "#0ea5a0"
const GREY = "#4b5563"
const LIGHT = "#9ca3af"
const LINE = "#e5e7eb"

const PAGE_W = 595.28
const PAGE_H = 841.89
const M = 48
const RIGHT = PAGE_W - M

// sanitize() → pdf-font.ts sanitizePdf (imporditud alias'ena üleval).

function fmtDate(iso?: string): string {
  const d = iso ? new Date(iso) : new Date()
  if (isNaN(d.getTime())) return fmtDate()
  const p = (n: number) => String(n).padStart(2, "0")
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`
}

interface WithdrawalLabels {
  title: string
  subtitle: string
  to: string // "Kellele"
  intro: string // avaldus-tekst (müügilepingust taganemine)
  orderNo: string // "Tellimuse number"
  orderedReceived: string // "Tellimuse / kättesaamise kuupäev"
  consumerName: string
  consumerAddress: string
  consumerSignature: string
  date: string
  footnote: string // "(*) Mittevajalik maha tõmmata."
}

// Per-locale (HARD RULE #14). Uus keel = uus võti siin.
const WITHDRAWAL_LABELS: Record<InvoiceLocale, WithdrawalLabels> = {
  et: {
    title: "TAGANEMISAVALDUSE TÜÜPVORM",
    subtitle: "(täitke ja tagastage see vorm ainult siis, kui soovite lepingust taganeda)",
    to: "Kellele",
    intro:
      "Käesolevaga teatan / teatame (*), et soovin / soovime (*) taganeda minu / meie (*) sõlmitud järgmise kauba müügilepingust:",
    orderNo: "Tellimuse number",
    orderedReceived: "Tellimuse esitamise kuupäev (*) / kauba kättesaamise kuupäev (*)",
    consumerName: "Tarbija(te) nimi",
    consumerAddress: "Tarbija(te) aadress",
    consumerSignature: "Tarbija(te) allkiri (ainult paberil esitamise korral)",
    date: "Kuupäev",
    footnote: "(*) Mittevajalik maha tõmmata.",
  },
  en: {
    title: "MODEL WITHDRAWAL FORM",
    subtitle: "(complete and return this form only if you wish to withdraw from the contract)",
    to: "To",
    intro:
      "I / We (*) hereby give notice that I / we (*) withdraw from my / our (*) contract of sale of the following goods:",
    orderNo: "Order number",
    orderedReceived: "Date of order (*) / date of receipt (*)",
    consumerName: "Name of consumer(s)",
    consumerAddress: "Address of consumer(s)",
    consumerSignature: "Signature of consumer(s) (only if this form is notified on paper)",
    date: "Date",
    footnote: "(*) Delete as appropriate.",
  },
}

export interface WithdrawalFormOptions {
  locale?: InvoiceLocale // sunni keel; muidu resolveLocale(order)
}

/** Taganemisavalduse tüüpvorm PDF (müüja eel-täidetud + tellimuse nr; tarbija väljad tühjad). */
export async function renderWithdrawalFormPdf(
  order: OrderData,
  orderNum: string | number,
  opts: WithdrawalFormOptions = {}
): Promise<Buffer> {
  const company = await getCompanyInfo(`withdrawal=${orderNum}`)
  const locale = opts.locale || resolveLocale(order)
  const W = WITHDRAWAL_LABELS[locale] || WITHDRAWAL_LABELS.et
  // Eeltäida tarbija nimi/aadress AINULT eraisikult (kui olemas) — abiks, aga jäta muudetavaks.
  const buyer = resolveBuyer(order, locale)

  return new Promise<Buffer>((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: "A4", margin: M })
      registerPdfFonts(doc) // Noto Sans — asendab Helvetica (Latin-1)
      const chunks: Buffer[] = []
      doc.on("data", (c: Buffer) => chunks.push(c))
      doc.on("end", () => resolve(Buffer.concat(chunks)))
      doc.on("error", reject)

      // Päis: wordmark
      const topY = M
      doc.font("Noto-BoldItalic").fontSize(24).fillColor(INK)
      doc.text("XL", M, topY, { lineBreak: false })
      const xlW = doc.widthOfString("XL")
      doc.font("Noto-Italic").fontSize(24).fillColor(TEAL)
      doc.text("market", M + xlW + 1, topY, { lineBreak: false })

      let y = topY + 46
      doc.font("Noto-Bold").fontSize(16).fillColor(INK)
      doc.text(sanitize(W.title), M, y, { width: RIGHT - M })
      y = doc.y + 4
      doc.font("Noto").fontSize(9).fillColor(LIGHT)
      doc.text(sanitize(W.subtitle), M, y, { width: RIGHT - M })
      y = doc.y + 14
      doc.moveTo(M, y).lineTo(RIGHT, y).strokeColor(LINE).lineWidth(1).stroke()
      y += 16

      // Kellele (müüja — eeltäidetud)
      doc.font("Noto-Bold").fontSize(10).fillColor(GREY)
      doc.text(sanitize(`${W.to}:`), M, y, { width: RIGHT - M })
      doc.font("Noto").fontSize(10).fillColor(INK)
      doc.text(sanitize(`${company.name}, ${company.address}, ${company.email}`), M, doc.y + 2, { width: RIGHT - M })
      y = doc.y + 16

      // Avaldus-tekst
      doc.font("Noto").fontSize(10).fillColor(INK)
      doc.text(sanitize(W.intro), M, y, { width: RIGHT - M, lineGap: 2 })
      y = doc.y + 14

      // Väljad — silt + täidetav joon (müüja täidab tellimuse nr; muu tühi)
      const field = (label: string, value?: string) => {
        doc.font("Noto-Bold").fontSize(9).fillColor(GREY)
        doc.text(sanitize(label), M, y, { width: RIGHT - M })
        y = doc.y + 2
        doc.font("Noto").fontSize(11).fillColor(INK)
        if (value && value.trim()) {
          doc.text(sanitize(value), M, y, { width: RIGHT - M })
          y = doc.y + 10
        } else {
          y += 14
        }
        doc.moveTo(M, y).lineTo(RIGHT, y).strokeColor(LINE).lineWidth(0.75).stroke()
        y += 16
      }

      field(W.orderNo, `#${orderNum}`)
      field(W.orderedReceived, fmtDate(order.created_at))
      field(W.consumerName, buyer.isCompany ? "" : buyer.name)
      field(W.consumerAddress, buyer.isCompany ? "" : buyer.lines.join(", "))
      field(W.consumerSignature)
      field(W.date)

      // Joonealune märkus
      y = Math.max(y, PAGE_H - 90)
      doc.font("Noto-Italic").fontSize(9).fillColor(LIGHT)
      doc.text(sanitize(W.footnote), M, y, { width: RIGHT - M })

      doc.end()
    } catch (e) {
      reject(e as Error)
    }
  })
}
