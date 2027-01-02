/**
 * supplier-document.ts — Tarnija arve DOKUMENDIPÕHINE mudel (Tarmo 2027-01-02).
 *
 * MIKS (VEVOR päris-arve CZ20261230000118 + kreeditarve CZ20261230000117):
 *  - Üks tellimus → MITU arvet (VEVOR saadab mitmes pakis) + osalisi kreeditarveid.
 *  - Arve võib olla MUUS VALUUTAS (CZK, kurss arvel 24.2477 CZK/EUR).
 *  - Efektiivne kulu = Σ arved − Σ kreeditarved (toodete neto + tarne eraldi).
 *
 * ÜKS TRANSFORM (HARD RULE #5): recordDocumentAndRecompute teeb KÕIK — salvestab dokumendi,
 * arvutab efektiivse EUR-kulu, jaotab selle ridadele (olemas apportion), uuendab xl_supplier_order
 * koondiku. Kutsuja (POST route praegu; tulevikus auto-hankevoog) haldab transaktsiooni.
 *
 * VALUUTA: *_original_cents = arvel olev valuuta minoorühik; *_eur_cents = ARVUTUSBAAS (EUR sent):
 *   eur = round(original / fx_rate). EUR-arvel fx_rate=1 → eur == original (ühilduv vana EUR-vooga).
 *
 * KULU-MÄRK: arve (doc_type='invoice') liidab, kreeditarve ('credit_note') lahutab.
 *   Efektiivne toodete neto = Σ_arved (net − discount) − Σ_kreedit (net − discount).
 *   "Special discount" (discount_*) VÄHENDAB toodete netot (VEVOR reavärk, mitte tarne).
 *   Tarne (shipping_*) on ERALDI (ei lähe toote-cost_net-i — vt order-invoice-apportion.ts).
 */

import type { PgLike } from "./order-invoice-apportion.js"
import { apportionSupplierInvoice } from "./order-invoice-apportion.js"

export type SupplierDocType = "invoice" | "credit_note"

export interface SupplierDocumentInput {
  order_id: string
  supplier_slug: string
  doc_type: SupplierDocType
  doc_no: string
  doc_date?: string | null // ISO (YYYY-MM-DD)
  currency?: string | null // ISO-kood; vaikimisi EUR
  fx_rate?: number | null // original ÷ fx_rate = EUR; vaikimisi 1
  net_original_cents?: number | null // toodete neto orig-valuutas (enne special discount'i)
  shipping_original_cents?: number | null
  discount_original_cents?: number | null
  ref_doc_no?: string | null // kreeditarvel: viide algarve doc_no-le
  created_by?: string | null
}

export interface EffectiveCost {
  effective_net_cents: number // toodete neto EUR (Σ arved − Σ kreedit, ≥0)
  effective_shipping_cents: number // tarne neto EUR (Σ arved − Σ kreedit, ≥0)
  doc_count: number
  invoice_count: number
  credit_count: number
  latest_invoice_no: string | null
}

/** CZK→EUR jne: EUR sent = round(orig sent / kurss). Kurss peab olema > 0. */
export function toEurCents(originalCents: number, fxRate: number): number {
  const orig = Math.round(Number(originalCents) || 0)
  const rate = Number(fxRate)
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error(`fx_rate peab olema > 0, sai: ${fxRate}`)
  }
  return Math.round(orig / rate)
}

function docId(supplierSlug: string, docNo: string): string {
  // Stabiilne, inimloetav id; UNIQUE(supplier_slug, doc_no) tagab idempotentsuse sõltumata id-st.
  return `xlsd_${supplierSlug}_${docNo}`.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 120)
}

/**
 * Salvesta (UPSERT) üks tarnija-dokument. Arvutab EUR-sendid originaalist + kursist.
 * Idempotentne: sama (supplier_slug, doc_no) → UPDATE (nt arve paranud).
 */
export async function upsertSupplierDocument(pg: PgLike, input: SupplierDocumentInput): Promise<void> {
  const currency = (input.currency || "EUR").trim().toUpperCase().slice(0, 8)
  const fxRate = input.fx_rate == null ? 1 : Number(input.fx_rate)
  if (!Number.isFinite(fxRate) || fxRate <= 0) {
    throw new Error(`fx_rate peab olema > 0, sai: ${input.fx_rate}`)
  }
  const netOrig = Math.max(0, Math.round(Number(input.net_original_cents) || 0))
  const shipOrig = Math.max(0, Math.round(Number(input.shipping_original_cents) || 0))
  const discOrig = Math.max(0, Math.round(Number(input.discount_original_cents) || 0))

  const id = docId(input.supplier_slug, input.doc_no)
  await pg.query(
    `INSERT INTO xl_supplier_document
       (id, order_id, supplier_slug, doc_type, doc_no, doc_date, currency, fx_rate,
        net_original_cents, net_eur_cents,
        shipping_original_cents, shipping_eur_cents,
        discount_original_cents, discount_eur_cents,
        ref_doc_no, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8, $9,$10, $11,$12, $13,$14, $15,$16)
     ON CONFLICT (supplier_slug, doc_no) DO UPDATE SET
       order_id                = EXCLUDED.order_id,
       doc_type                = EXCLUDED.doc_type,
       doc_date                = EXCLUDED.doc_date,
       currency                = EXCLUDED.currency,
       fx_rate                 = EXCLUDED.fx_rate,
       net_original_cents      = EXCLUDED.net_original_cents,
       net_eur_cents           = EXCLUDED.net_eur_cents,
       shipping_original_cents = EXCLUDED.shipping_original_cents,
       shipping_eur_cents      = EXCLUDED.shipping_eur_cents,
       discount_original_cents = EXCLUDED.discount_original_cents,
       discount_eur_cents      = EXCLUDED.discount_eur_cents,
       ref_doc_no              = EXCLUDED.ref_doc_no`,
    [
      id,
      input.order_id,
      input.supplier_slug,
      input.doc_type,
      input.doc_no,
      input.doc_date || null,
      currency,
      fxRate,
      netOrig,
      toEurCents(netOrig, fxRate),
      shipOrig,
      toEurCents(shipOrig, fxRate),
      discOrig,
      toEurCents(discOrig, fxRate),
      input.ref_doc_no || null,
      input.created_by || null,
    ]
  )
}

/**
 * Efektiivne kulu (EUR) kõigist selle (order, supplier) dokumentidest.
 * Arve liidab, kreeditarve lahutab. Toodete neto = net − discount. Clamp ≥ 0.
 */
export async function computeEffectiveCost(
  pg: PgLike,
  orderId: string,
  supplierSlug: string
): Promise<EffectiveCost> {
  const { rows } = await pg.query(
    `SELECT doc_type, doc_no, doc_date,
            net_eur_cents, shipping_eur_cents, discount_eur_cents
       FROM xl_supplier_document
      WHERE order_id = $1 AND supplier_slug = $2
      ORDER BY doc_date NULLS LAST, doc_no`,
    [orderId, supplierSlug]
  )
  let net = 0
  let shipping = 0
  let invoiceCount = 0
  let creditCount = 0
  let latestInvoiceNo: string | null = null
  for (const r of rows) {
    const sign = r.doc_type === "credit_note" ? -1 : 1
    const docNet = (Number(r.net_eur_cents) || 0) - (Number(r.discount_eur_cents) || 0)
    net += sign * docNet
    shipping += sign * (Number(r.shipping_eur_cents) || 0)
    if (r.doc_type === "credit_note") creditCount++
    else {
      invoiceCount++
      latestInvoiceNo = String(r.doc_no) // read ORDER BY doc_date → viimane arve jääb
    }
  }
  return {
    effective_net_cents: Math.max(0, Math.round(net)),
    effective_shipping_cents: Math.max(0, Math.round(shipping)),
    doc_count: rows.length,
    invoice_count: invoiceCount,
    credit_count: creditCount,
    latest_invoice_no: latestInvoiceNo,
  }
}

export interface RecordResult {
  effective: EffectiveCost
  apportion: Awaited<ReturnType<typeof apportionSupplierInvoice>>
}

/**
 * ÜKS TRANSFORM: salvesta dokument → arvuta efektiivne EUR-kulu → jaota ridadele →
 * uuenda xl_supplier_order koondik. Kutsuja haldab transaktsiooni (BEGIN/COMMIT).
 *
 * xl_supplier_order.invoice_net_cents = efektiivne toodete neto (EUR), invoice_shipping_cents =
 * efektiivne tarne (EUR) — nii loevad olemas-lugejad (osturaamat fallback, apportion) õiget summat.
 */
export async function recordDocumentAndRecompute(
  pg: PgLike,
  input: SupplierDocumentInput
): Promise<RecordResult> {
  await upsertSupplierDocument(pg, input)
  const effective = await computeEffectiveCost(pg, input.order_id, input.supplier_slug)

  // Jaota efektiivne toodete neto ridadele (cost_source='invoice'). 0 → kõik read 0 (netto-tasa).
  const apportion = await apportionSupplierInvoice(pg, input.order_id, input.supplier_slug, effective.effective_net_cents)

  const id = `xlso_${input.order_id}_${input.supplier_slug}`.slice(0, 120)
  const by = input.created_by || null
  await pg.query(
    `INSERT INTO xl_supplier_order
       (id, order_id, supplier_slug, invoice_no, invoice_net_cents, invoice_shipping_cents,
        invoice_received_at, invoice_by)
     VALUES ($1,$2,$3,$4,$5,$6, now(), $7)
     ON CONFLICT (order_id, supplier_slug) DO UPDATE SET
       invoice_no             = EXCLUDED.invoice_no,
       invoice_net_cents      = EXCLUDED.invoice_net_cents,
       invoice_shipping_cents = EXCLUDED.invoice_shipping_cents,
       invoice_received_at    = now(),
       invoice_by             = EXCLUDED.invoice_by,
       updated_at             = now()`,
    [
      id,
      input.order_id,
      input.supplier_slug,
      effective.latest_invoice_no,
      effective.effective_net_cents,
      effective.effective_shipping_cents,
      by,
    ]
  )

  return { effective, apportion }
}
