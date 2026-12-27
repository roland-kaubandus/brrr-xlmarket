/**
 * RAAMATUPIDAJA PÄEVARAAMAT (müügiraamat + osturaamat + KM-kokkuvõte + tagastused).
 *
 * ÜKS SSoT-transform (HARD RULE #5) — `buildAccountantLedger({from,to,query,pg})` toob KÕIK
 * neli raamatut DOKUMENDI-TASANDIL (rida per arve / per kreeditarve / per ostuarve / per tagastus),
 * erinevalt `xl-report.ts`-ist, mis agregeerib kuu kokku. Formatter (`xl-accountant-export.ts`)
 * teeb sellest XLSX-i + ZIP-i; route renderdab PDF-id.
 *
 * KÕIK summad SENTIDES (nagu order.total / xl_order_line_cost.*_cents / montonio_refund.amount_cents).
 * NETO/KM-valem = computeInvoiceTotals SSoT (A2 parandus — bruto sisaldab KM, net = kokku − KM).
 *
 * Allikad:
 *  - MÜÜGIRAAMAT: order (query.graph, dekoreeritud totals) + computeInvoiceTotals + resolveInvoiceNumber;
 *    kreeditarved credit_note_number + return_item → xl_order_line_cost (tagasi-tulnud kauba bruto).
 *  - OSTURAAMAT: xl_supplier_order (invoice_no täidetud) + getSupplierTax (0% pöördmaks + KMKR).
 *  - KM-KOKKUVÕTE: müük grupeeritud määra kaupa − kreeditarved + ühendusesisene soetamine (0% pöördmaks).
 *  - TAGASTUSED: montonio_refund (Montonio automaatne vs käsitsi pangaülekanne manual_resolution kaudu).
 *
 * Tarnija-agnostiline (HARD #5/#14): tarnija nimi + KMKR + pöördmaks tulevad suppliers.generated.yaml-ist
 * (getSupplierTax / listSuppliers), MITTE "VEVOR"-hardcode. Uus tarnija = YAML-rida, 0 koodimuudatust.
 */
import type { OrderData } from "./email.js"
import { computeInvoiceTotals } from "./invoice-totals.js"
import { resolveInvoiceNumber } from "./invoice-view.js"
import { getSupplierTax, listSuppliers } from "./supplier-info.js"
import { getCompanyInfo } from "./company-info.js"
import { sellVatRate } from "./pricing-invert.js"

function cents(v: number | string | null | undefined): number {
  const n = typeof v === "string" ? Number(v) : v || 0
  return Math.round(n || 0)
}

export type DocType = "arve" | "kreedit"

export interface SalesRow {
  docNo: string // arve/kreeditarve number (seeria või #display_id fallback)
  date: string // ISO (arve: order.created_at; kreedit: issued_at)
  type: DocType
  customer: string // ostja nimi (ettevõte VÕI eraisik)
  vatId: string | null // KMKR (ainult ettevõttel), kreeditarvel = algarve ostja KMKR
  orderNo: number | null // meie tellimuse display_id
  refDoc: string | null // kreeditarve → viide algarvele; arvel null
  netCents: number // maksustatav väärtus (KM-ta); kreeditarvel negatiivne
  vatRate: number // KM määr %
  vatCents: number // KM summa; kreeditarvel negatiivne
  grossCents: number // kokku (KM sees); kreeditarvel negatiivne
}

export interface PurchaseRow {
  supplier: string // tarnija nimi (YAML)
  supplierSlug: string
  invoiceNo: string // tarnija arve number
  supplierOrderNo: string | null // tarnija tellimuse number
  date: string // ISO (invoice_received_at)
  orderNo: number | null // seotud meie tellimus (display_id)
  netCents: number // kaup KM-ta
  shippingCents: number // tarnekulu KM-ta
  totalCents: number // net + shipping
  reverseCharge: boolean // 0% pöördmaks (ühendusesisene soetamine)
  supplierVatId: string | null // tarnija KMKR
}

export interface VatSummaryRow {
  label: string // selgitav silt (eesti)
  rate: number // KM määr %
  netCents: number
  vatCents: number
  grossCents: number
}

export type RefundMethod = "montonio" | "bank_transfer"

export interface RefundRow {
  date: string // ISO (created_at)
  orderNo: number | null
  amountCents: number
  method: RefundMethod
  status: string // confirmed | pending | failed
  resolvedAt: string | null // confirmed_at
}

export interface AccountantLedger {
  from: string // ISO
  to: string // ISO (eksklusiivne)
  currency: string
  buyerVatId: string | null // MEIE (ostja) KMKR ettevõtte-seadetest (getCompanyInfo) — ostuarve pöördmaks-märkel
  sales: SalesRow[]
  purchases: PurchaseRow[]
  vatSummary: VatSummaryRow[]
  refunds: RefundRow[]
  // Dokumendi-nimekirjad PDF-ZIP-i jaoks (route renderdab).
  invoiceOrderIds: string[] // order_id → renderInvoicePdf
  creditNoteReturnIds: { returnId: string; orderId: string; number: string }[] // → renderCreditNotePdf
  totals: {
    salesNetCents: number
    salesVatCents: number
    salesGrossCents: number
    creditNetCents: number
    creditVatCents: number
    creditGrossCents: number
    purchaseNetCents: number
    purchaseShippingCents: number
    refundConfirmedCents: number
  }
}

// Ostja nimi + KMKR algarve/kreeditarve jaoks (sama loogika kui resolveBuyer, väljad otse).
function buyerFields(o: OrderData): { name: string; vatId: string | null } {
  const a = (o.billing_address || o.shipping_address) as
    | { company?: string; first_name?: string; last_name?: string }
    | undefined
  const companyName = (
    (o as any).company?.name ||
    a?.company ||
    (o.metadata?.company_name as string) ||
    ""
  ).trim()
  const vat = (
    (o as any).company?.vat ||
    (o.metadata?.company_vat as string) ||
    ""
  ).trim()
  const person = `${a?.first_name || ""} ${a?.last_name || ""}`.trim()
  const name = companyName || person || o.email || "—"
  return { name, vatId: vat || null }
}

const ORDER_FIELDS = [
  "id",
  "display_id",
  "created_at",
  "total",
  "subtotal",
  "shipping_total",
  "tax_total",
  "currency_code",
  "is_draft_order",
  "status",
  "email",
  "metadata",
  "billing_address.*",
  "shipping_address.*",
  "items.*",
  "items.product.metadata",
]

export async function buildAccountantLedger(opts: {
  from: Date
  to: Date
  query: any
  pg: { query: <T = any>(text: string, params?: any[]) => Promise<{ rows: T[] }> }
}): Promise<AccountantLedger> {
  const { from, to, query, pg } = opts
  const fromIso = from.toISOString()
  const toIso = to.toISOString()
  let currency = "EUR"

  // MEIE (ostja/müüja) KMKR = ettevõtte-seaded (getCompanyInfo SSoT), MITTE tarnija-konstant.
  // Ostuarve pöördmaksustamise märkel kuvatakse OSTJA KMKR (meie), tarnija ENDA KMKR on eraldi (null kui teadmata).
  const company = await getCompanyInfo("raamatupidaja-eksport")
  const buyerVatId = company.vat || null

  // ── MÜÜGIRAAMAT: arved (tellimused perioodis) ───────────────────────────
  const { data: orders } = await query.graph({
    entity: "order",
    fields: ORDER_FIELDS,
    filters: { created_at: { $gte: fromIso, $lt: toIso } },
  })

  const sales: SalesRow[] = []
  const invoiceOrderIds: string[] = []
  const buyerByOrderId = new Map<string, { name: string; vatId: string | null; displayId: number | null }>()
  let salesNet = 0
  let salesVat = 0
  let salesGross = 0
  // KM-grupeering (määr → neto/km/bruto)
  const vatByRate = new Map<number, { net: number; vat: number; gross: number }>()
  const addVat = (rate: number, net: number, vat: number, gross: number) => {
    const row = vatByRate.get(rate) || { net: 0, vat: 0, gross: 0 }
    row.net += net
    row.vat += vat
    row.gross += gross
    vatByRate.set(rate, row)
  }

  for (const o of orders || []) {
    if (o.is_draft_order) continue
    if (o.status === "canceled") continue
    const od = o as unknown as OrderData
    const tot = computeInvoiceTotals(od)
    currency = (tot.currency || currency).toUpperCase()
    const buyer = buyerFields(od)
    buyerByOrderId.set(o.id, { ...buyer, displayId: o.display_id ?? null })
    const docNo = resolveInvoiceNumber(od, o.display_id ?? o.id)
    const net = cents(tot.net)
    const vat = cents(tot.vat)
    const gross = cents(tot.grandTotal)
    sales.push({
      docNo,
      date: new Date(o.created_at).toISOString(),
      type: "arve",
      customer: buyer.name,
      vatId: buyer.vatId,
      orderNo: o.display_id ?? null,
      refDoc: null,
      netCents: net,
      vatRate: tot.vatRate,
      vatCents: vat,
      grossCents: gross,
    })
    invoiceOrderIds.push(o.id)
    salesNet += net
    salesVat += vat
    salesGross += gross
    addVat(tot.vatRate, net, vat, gross)
  }

  // ── MÜÜGIRAAMAT: kreeditarved (perioodis väljastatud) ────────────────────
  // Kreeditarve summa = tagasi-tulnud kauba bruto (sell_gross × qty) → net/km tuletatud määrast.
  const cnRows = await pg.query<{
    number: string
    issued_at: string
    order_id: string
    return_id: string
    display_id: number | null
    gross_cents: string
  }>(
    `SELECT cnn.number, cnn.issued_at, cnn.order_id, cnn.return_id,
            o.display_id,
            COALESCE(SUM(lc.sell_gross_cents * ri.quantity),0) AS gross_cents
       FROM credit_note_number cnn
       JOIN "order" o              ON o.id = cnn.order_id
       LEFT JOIN return_item ri    ON ri.return_id = cnn.return_id
       LEFT JOIN xl_order_line_cost lc ON lc.line_item_id = ri.item_id
      WHERE cnn.issued_at >= $1 AND cnn.issued_at < $2
      GROUP BY cnn.number, cnn.issued_at, cnn.order_id, cnn.return_id, o.display_id
      ORDER BY cnn.issued_at`,
    [fromIso, toIso]
  )

  // Ostja + algarve-number kreeditarvetele (tellimus võib olla perioodist VÄLJAS → lisapäring).
  const cnOrderIds = cnRows.rows.map((r) => r.order_id).filter((id) => !buyerByOrderId.has(id))
  if (cnOrderIds.length) {
    const { data: cnOrders } = await query.graph({
      entity: "order",
      fields: ORDER_FIELDS,
      filters: { id: Array.from(new Set(cnOrderIds)) },
    })
    for (const o of cnOrders || []) {
      const buyer = buyerFields(o as unknown as OrderData)
      buyerByOrderId.set(o.id, { ...buyer, displayId: o.display_id ?? null })
    }
  }
  // Algarve-number resolve jaoks: lihtne #display_id (seeria OFF) — resolveInvoiceNumber vajab OrderData,
  // kreeditarve viitab display_id-le, mis on buyerByOrderId-s.
  const creditNoteReturnIds: { returnId: string; orderId: string; number: string }[] = []
  let creditNet = 0
  let creditVat = 0
  let creditGross = 0
  // KM määr kreeditarvele = müügi kaalutud määr (fallback 24) — tagastus kannab sama KM kui müük.
  const salesVatRate = salesNet > 0 && salesVat > 0 ? Math.round((salesVat / salesNet) * 100) : 24
  for (const r of cnRows.rows) {
    const buyer = buyerByOrderId.get(r.order_id)
    const gross = cents(r.gross_cents)
    const rate = salesVatRate
    const net = Math.round(gross / (1 + rate / 100))
    const vat = gross - net
    const refDoc = buyer?.displayId != null ? `#${buyer.displayId}` : null
    sales.push({
      docNo: r.number,
      date: new Date(r.issued_at).toISOString(),
      type: "kreedit",
      customer: buyer?.name || "—",
      vatId: buyer?.vatId || null,
      orderNo: r.display_id ?? buyer?.displayId ?? null,
      refDoc,
      netCents: -net,
      vatRate: rate,
      vatCents: -vat,
      grossCents: -gross,
    })
    creditNoteReturnIds.push({ returnId: r.return_id, orderId: r.order_id, number: r.number })
    creditNet += net
    creditVat += vat
    creditGross += gross
    addVat(rate, -net, -vat, -gross)
  }

  // ── OSTURAAMAT: tarnija arved (invoice_no täidetud, laekunud perioodis) ──
  const supplierNames = new Map(listSuppliers().map((s) => [s.slug, s.name]))
  const poRows = await pg.query<{
    supplier_slug: string
    invoice_no: string
    supplier_order_no: string | null
    invoice_received_at: string
    invoice_net_cents: string | null
    invoice_shipping_cents: string | null
    display_id: number | null
  }>(
    `SELECT so.supplier_slug, so.invoice_no, so.supplier_order_no, so.invoice_received_at,
            so.invoice_net_cents, so.invoice_shipping_cents, o.display_id
       FROM xl_supplier_order so
       LEFT JOIN "order" o ON o.id = so.order_id
      WHERE so.invoice_no IS NOT NULL
        AND so.invoice_received_at >= $1 AND so.invoice_received_at < $2
      ORDER BY so.invoice_received_at`,
    [fromIso, toIso]
  )
  const purchases: PurchaseRow[] = []
  let purchaseNet = 0
  let purchaseShipping = 0
  let reverseChargeNet = 0
  for (const r of poRows.rows) {
    const slug = r.supplier_slug
    const tax = getSupplierTax(slug)
    const net = cents(r.invoice_net_cents)
    const shipping = cents(r.invoice_shipping_cents)
    purchases.push({
      supplier: supplierNames.get(slug) || slug.toUpperCase(),
      supplierSlug: slug,
      invoiceNo: r.invoice_no,
      supplierOrderNo: r.supplier_order_no,
      date: new Date(r.invoice_received_at).toISOString(),
      orderNo: r.display_id ?? null,
      netCents: net,
      shippingCents: shipping,
      totalCents: net + shipping,
      reverseCharge: tax?.reverse_charge === true,
      supplierVatId: tax?.vat_id ?? null,
    })
    purchaseNet += net
    purchaseShipping += shipping
    if (tax?.reverse_charge === true) reverseChargeNet += net + shipping
  }

  // ── KM-KOKKUVÕTE (müük − kreedit grupeeritud + ühendusesisene soetamine) ──
  const vatSummary: VatSummaryRow[] = []
  for (const [rate, v] of Array.from(vatByRate.entries()).sort((a, b) => b[0] - a[0])) {
    vatSummary.push({
      label: `Müük (KM ${rate}%)`,
      rate,
      netCents: v.net,
      vatCents: v.vat,
      grossCents: v.gross,
    })
  }
  if (reverseChargeNet > 0) {
    // ÜHENDUSESISENE SOETAMINE (pöördmaksustamine) — raamatupidaja deklareerib KMD-s MÕLEMAD:
    //   (1) ARVESTATUD KM soetuselt (KMD lahter 1/4) ja
    //   (2) SAMA summa SISENDKÄIBEMAKSUNA mahaarvatav (KMD lahter 5) → netosaldo KM = 0.
    // Tarmo 2026-12-27: näita eraldi (soetusväärtus + arvestatud KM + sama sisendkäibemaksuna).
    // KM määr = config/pricing-rules.yaml:sell_vat_rate SSoT (sellVatRate), MITTE hardcode (HARD #14).
    // Lõpliku kuju kinnitab raamatupidaja → määr on seadistatav (yaml), struktuur siin.
    const rate = sellVatRate() // 0.24 praegu; null kui yaml puudub
    const ratePct = rate != null ? Math.round(rate * 100) : 24
    const calcVat = rate != null ? Math.round(reverseChargeNet * rate) : 0
    // (0) soetusväärtus (maksustatav soetus, KM-ta)
    vatSummary.push({
      label: "Ühendusesisene soetamine — soetusväärtus",
      rate: 0,
      netCents: reverseChargeNet,
      vatCents: 0,
      grossCents: reverseChargeNet,
    })
    // (1) arvestatud KM soetuselt (tasumisele)
    vatSummary.push({
      label: `Ühendusesisene soetamine — arvestatud KM (${ratePct}%)`,
      rate: ratePct,
      netCents: reverseChargeNet,
      vatCents: calcVat,
      grossCents: calcVat,
    })
    // (2) sama summa sisendkäibemaksuna (mahaarvatav) → netosaldo KM 0
    vatSummary.push({
      label: "Ühendusesisene soetamine — sisendkäibemaks (mahaarvatav)",
      rate: ratePct,
      netCents: 0,
      vatCents: -calcVat,
      grossCents: -calcVat,
    })
  }

  // ── TAGASTUSED (Montonio automaatne vs käsitsi pangaülekanne) ────────────
  const refRows = await pg.query<{
    created_at: string
    display_id: number | null
    amount_cents: string
    status: string
    confirmed_at: string | null
    method: string | null
  }>(
    `SELECT mr.created_at, o.display_id, mr.amount_cents, mr.status, mr.confirmed_at,
            mr.montonio_response->'manual_resolution'->>'method' AS method
       FROM montonio_refund mr
       LEFT JOIN "order" o ON o.id = mr.order_id
      WHERE mr.created_at >= $1 AND mr.created_at < $2
      ORDER BY mr.created_at`,
    [fromIso, toIso]
  )
  const refunds: RefundRow[] = []
  let refundConfirmed = 0
  for (const r of refRows.rows) {
    const method: RefundMethod = r.method === "bank_transfer" ? "bank_transfer" : "montonio"
    const amt = cents(r.amount_cents)
    refunds.push({
      date: new Date(r.created_at).toISOString(),
      orderNo: r.display_id ?? null,
      amountCents: amt,
      method,
      status: r.status,
      resolvedAt: r.confirmed_at ? new Date(r.confirmed_at).toISOString() : null,
    })
    if (r.status === "confirmed") refundConfirmed += amt
  }

  return {
    from: fromIso,
    to: toIso,
    currency,
    buyerVatId,
    sales,
    purchases,
    vatSummary,
    refunds,
    invoiceOrderIds,
    creditNoteReturnIds,
    totals: {
      salesNetCents: salesNet,
      salesVatCents: salesVat,
      salesGrossCents: salesGross,
      creditNetCents: creditNet,
      creditVatCents: creditVat,
      creditGrossCents: creditGross,
      purchaseNetCents: purchaseNet,
      purchaseShippingCents: purchaseShipping,
      refundConfirmedCents: refundConfirmed,
    },
  }
}
