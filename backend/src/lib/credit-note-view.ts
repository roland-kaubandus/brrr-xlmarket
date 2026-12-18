import type { InvoiceLocale } from "./invoice-view.js"

// KREEDITARVE VAADE — jagatud sildikiht nii PDF-ile (credit-note-pdf.ts) kui HTML-ile
// (email.ts renderCreditNoteHtml). HARD RULE #5: üks sildi-SSoT, kaks kutsujat → PDF ja HTML EI lahkne.
//
// Kreeditarve TAASKASUTAB arve-vaate jagatud osi (invoice-view.ts): resolveLocale, resolveBuyer,
// itemTitle, resolveInvoiceNumber (originaalarve viite jaoks) ja LABELS (müüja/ostja/veerud/KM-kokkuvõte).
// Siin AINULT kreeditarve-spetsiifilised sildid (pealkiri, viide-arvele, staatus, negatiiv-märge).

export interface CreditLabels {
  creditNote: string // dokumendi pealkiri
  creditNoteNo: string // "Kreeditarve nr"
  refLine: (invNo: string, date: string) => string // "Viide arvele nr X (DD.MM.YYYY)"
  status: string // "Tagastus vormistatud" (vrd arve "Makse on kinnitatud")
  creditTotal: string // "Kreedit kokku" (vrd arve "Kokku tasutud")
  returnedNote: string // tabeli-alune: "Tagastatud kaubad; summad negatiivsed"
}

export const CREDIT_LABELS: Record<InvoiceLocale, CreditLabels> = {
  et: {
    creditNote: "KREEDITARVE",
    creditNoteNo: "Kreeditarve nr",
    refLine: (inv, d) => `Viide arvele nr ${inv} (${d})`,
    status: "Tagastus vormistatud",
    creditTotal: "Kreedit kokku",
    returnedNote: "Tagastatud kaubad — summad on negatiivsed (kreedit). Hinnad sisaldavad käibemaksu.",
  },
  en: {
    creditNote: "CREDIT NOTE",
    creditNoteNo: "Credit note no",
    refLine: (inv, d) => `Reference to invoice no ${inv} (${d})`,
    status: "Refund processed",
    creditTotal: "Total credited",
    returnedNote: "Returned goods — amounts are negative (credit). Prices include VAT.",
  },
}

// Kreeditarve number (Tarmo A3 #4): kui tagastusele on allokeeritud seeria-number
// (credit-note-number.ts), kasuta seda; muidu fallback-viide KR-#<tagastuse nr / id-lõpp>.
export function resolveCreditNoteNumber(
  explicitNumber: string | undefined | null,
  returnDisplayId: number | undefined | null,
  returnId: string
): string {
  const explicit = (explicitNumber || "").trim()
  if (explicit) return explicit
  const ref = returnDisplayId != null ? String(returnDisplayId) : returnId.slice(-8)
  return `KR-#${ref}`
}
