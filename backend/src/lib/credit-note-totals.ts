import type { CreditNoteData } from "./email.js"
import { shopVatRate } from "./site-profile.js"

// KREEDITARVE summad — ÜKS SSoT nii PDF-ile (credit-note-pdf.ts) kui HTML-ile (email.ts).
// HARD RULE #5: üks transform, kaks kutsujat → PDF ja HTML EI lahkne.
//
// Summad arvutatakse MAGNITUUDINA (positiivsed); vaade (PDF/HTML) renderdab NEGATIIVSENA (kreedit).
// KÕIK BRUTO (KM sees) — pood on tax-inclusive, nagu arvel (invoice-totals.ts). Kreeditarve
// dokumenteerib TAGASTATUD kaubad: iga rea bruto = originaalrea ühikuhind × TAGASTATUD kogus.
//   - itemsGross = Σ tagastatud ridade bruto.
//   - grandTotal = tegelik tagastatud summa (return.refund_amount) kui > itemsGross (sisaldab tarnet),
//     muidu = itemsGross (tarnet ei tagastata → shipping 0). Garanteerib itemsGross+shipping=grandTotal.
//   - KM tuletatakse originaaltellimuse määrast (vat_rate, fallback 24% = Eesti sell_vat SSoT),
//     rakendatud tax-inclusive grandTotal'ile: net = grandTotal × 100/(100+määr), vat = grandTotal − net.
export interface CreditNoteTotals {
  itemsGross: number // tagastatud kaubad kokku bruto (magnituud)
  shippingGross: number // tagastatud tarne bruto (magnituud; tavaliselt 0)
  grandTotal: number // kreedit kokku bruto (magnituud)
  net: number // maksustatav väärtus = kokku − KM (KMS § 37)
  vat: number // sisalduv käibemaks
  vatRate: number // KM määr % (originaaltellimusest, fallback 24)
  currency: string
}

export function computeCreditNoteTotals(cn: CreditNoteData): CreditNoteTotals {
  const items = cn.items || []
  const itemsGross = items.reduce(
    (s, it) => s + Math.abs(it.total ?? it.unit_price * it.quantity),
    0
  )
  const refund = Math.abs(cn.refund_amount || 0)
  // Tarnet tagastatakse AINULT kui tegelik refund ületab kaupade summa (täis-tagastus + tarne).
  // Väiksem refund (nt käitlustasu maha) → dokumenteerime kaupade täisväärtuse (subscriber logib hälbe).
  const shippingGross = refund > itemsGross + 1 ? refund - itemsGross : 0
  const grandTotal = itemsGross + shippingGross

  const vatRate = cn.vat_rate && cn.vat_rate > 0 ? cn.vat_rate : Math.round(shopVatRate() * 100)
  // Tax-inclusive: neto = bruto × 100/(100+määr); KM = bruto − neto. Ümardus sentideni.
  const net = Math.round((grandTotal * 100) / (100 + vatRate))
  const vat = grandTotal - net

  return { itemsGross, shippingGross, grandTotal, net, vat, vatRate, currency: cn.currency_code }
}
