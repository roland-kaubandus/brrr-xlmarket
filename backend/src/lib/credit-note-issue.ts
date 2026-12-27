import { sendCreditNote, type OrderData, type CreditNoteData, type CreditNoteItem } from "./email.js"
import { allocateCreditNoteNumber, creditNoteSeriesEnabled } from "./credit-note-number.js"
import { computeInvoiceTotals } from "./invoice-totals.js"
import { notifyTelegram } from "./telegram.js"

// KREEDITARVE VÄLJASTUS — JAGATUD SSoT (HARD RULE #5: üks transform, kaks kutsujat).
// Kutsujad: (1) refund-route `xl-return-refund` (admin kinnitab "Vastab" → raha-tagastus + kreeditarve
// SAMAS voos, Tarmo nõue 2026-12-20) ja (2) subscriber `return-received.ts` (ühilduvus, kui keegi
// kunagi emiteerib `order.return_received` — tänane receive-route EI emiteeri enam).
//
// Loeb (1) TAGASTUSE (tagastatud read + kogused + refund_amount) ja (2) ORIGINAALTELLIMUSE (ostja-plokk ·
// keel · originaalarve nr+kuupäev · KM-määr) → ehitab CreditNoteData → sendCreditNote (PDF + kiri
// kliendile + BCC arved@). OSALINE tagastus: received_quantity (tegelik kätte saadud kogus).
//
// IDEMPOTENTNE: kreeditarve-number on return_id-põhine (credit_note_number tabel). allocate.isNew=false
// → juba väljastatud → EI saada uuesti (sama tagastuse kordus-"Vastab" = NO-OP kreeditarve poolel, nagu
// refund-ledger raha poolel). Seeria VÄLJAS (fallback KR-#) → dedupe-tabelit pole → kutsuja idempotentsus
// (refund-ledger) kaitseb; staging+prod seeria ON sees → tabel dedupeerib.
//
// FAIL-LOUD (HARD RULE #5): iga viga → logi + Telegram, EI throw (üks tagastus ei tohi refund-voogu peatada).

type QueryContainer = { resolve: (key: string) => any }

export type IssueCreditNoteResult = {
  ok: boolean
  sent: boolean
  credit_note_number?: string
  reason?: string
}

/**
 * loadCreditNoteParts — KREEDITARVE ANDMETE LUGEMINE (read-only, ÜKS SSoT, HARD RULE #5).
 *
 * Toob (1) tagastuse (read + kogused + refund_amount) ja (2) originaaltellimuse (ostja · keel ·
 * KM-määr) → ehitab CreditNoteItem[] + vatRate. EI allokeeri numbrit, EI saada midagi (puhas read).
 *
 * Kaks kutsujat: (a) issueCreditNote (saatmise-voog, allokeerib numbri + sendCreditNote) ja
 * (b) xl-report ?format=accountant (ZIP — renderdab PDF-i olemasoleva numbriga). Sama transform
 * (rea-mapping) → emaili-PDF ja raamatupidaja-ZIP-i PDF EI lahkne kunagi.
 */
export type CreditNoteParts =
  | {
      ok: true
      ret: { id: string; display_id?: number; refund_amount?: number; received_at?: string; created_at?: string }
      order: OrderData
      items: CreditNoteItem[]
      vatRate: number
    }
  | { ok: false; reason: string }

export async function loadCreditNoteParts(
  query: any,
  { orderId, returnId }: { orderId: string; returnId: string }
): Promise<CreditNoteParts> {
  // (1) TAGASTUS — tagastatud read + kogused + tegelik refund-summa.
  const { data: [ret] } = await query.graph({
    entity: "return",
    fields: [
      "id",
      "display_id",
      "refund_amount",
      "received_at",
      "created_at",
      "order_id",
      "status",
      "items.quantity",
      "items.received_quantity",
      "items.damaged_quantity",
      "items.item.*",
      "items.item.product.metadata",
    ],
    filters: { id: returnId },
  })
  if (!ret) return { ok: false, reason: "return_not_found" }

  // (2) ORIGINAALTELLIMUS — ostja-plokk · keel · originaalarve nr+kuupäev · KM-määr.
  const { data: [order] } = await query.graph({
    entity: "order",
    fields: [
      "id",
      "display_id",
      "created_at",
      "email",
      "total",
      "subtotal",
      "shipping_total",
      "tax_total",
      "currency_code",
      "metadata",
      "items.*",
      "shipping_address.*",
      "billing_address.*",
    ],
    filters: { id: orderId },
  })
  if (!order) return { ok: false, reason: "order_not_found" }

  const o = order as unknown as OrderData
  const vatRate = computeInvoiceTotals(o).vatRate

  const retItems = (ret.items || []) as Array<{
    quantity?: number
    received_quantity?: number
    item?: {
      title?: string
      unit_price?: number
      currency_code?: string
      product?: { metadata?: Record<string, unknown> }
    }
  }>
  const items: CreditNoteItem[] = []
  for (const ri of retItems) {
    const li = ri.item
    if (!li) continue
    const qty = ri.received_quantity != null && ri.received_quantity > 0 ? ri.received_quantity : ri.quantity ?? 0
    if (qty <= 0) continue
    const unit = typeof li.unit_price === "number" ? li.unit_price : 0
    const et = li.product?.metadata?.title_et
    items.push({
      title: li.title || "—",
      ...(typeof et === "string" && et.trim() ? { title_et: et.trim() } : {}),
      quantity: qty,
      unit_price: unit,
      total: unit * qty,
      currency_code: li.currency_code || o.currency_code,
    })
  }
  if (!items.length) return { ok: false, reason: "no_items" }

  return {
    ok: true,
    ret: {
      id: ret.id,
      ...(ret.display_id != null ? { display_id: ret.display_id } : {}),
      ...(typeof ret.refund_amount === "number" ? { refund_amount: ret.refund_amount } : {}),
      ...(ret.received_at ? { received_at: ret.received_at } : {}),
      ...(ret.created_at ? { created_at: ret.created_at } : {}),
    },
    order: o,
    items,
    vatRate,
  }
}

export async function issueCreditNote(
  container: QueryContainer,
  { orderId, returnId }: { orderId: string; returnId: string }
): Promise<IssueCreditNoteResult> {
  const logger = container.resolve("logger")

  try {
    const query = container.resolve("query")

    const parts = await loadCreditNoteParts(query, { orderId, returnId })
    if (!parts.ok) {
      if (parts.reason === "return_not_found") {
        logger.warn(`[CREDIT-NOTE] Tagastust ${returnId} ei leitud — kreeditarve vahele`)
        await notifyTelegram(`🧾❌ Kreeditarve: tagastust ${returnId} ei leitud (tellimus ${orderId})`).catch(() => {})
        return { ok: false, sent: false, reason: "return_not_found" }
      }
      if (parts.reason === "order_not_found") {
        logger.warn(`[CREDIT-NOTE] Originaaltellimust ${orderId} ei leitud — kreeditarve vahele`)
        await notifyTelegram(`🧾❌ Kreeditarve: originaaltellimust ${orderId} ei leitud (tagastus ${returnId})`).catch(() => {})
        return { ok: false, sent: false, reason: "order_not_found" }
      }
      // no_items
      logger.warn(`[CREDIT-NOTE] Tagastusel ${returnId} pole tagastatud ridu (kogus 0) — kreeditarve vahele`)
      await notifyTelegram(
        `🧾⚠️ Kreeditarve vahele — tagastusel ${returnId} (tellimus ${orderId}) pole tagastatud ridu (kogus 0).`
      ).catch(() => {})
      return { ok: false, sent: false, reason: parts.reason }
    }

    const { ret, order: o, items, vatRate } = parts

    // Kreeditarve-number (idempotent return_id-põhine). isNew=false → JUBA väljastatud → EI saada uuesti.
    let creditNoteNumber: string | undefined
    if (creditNoteSeriesEnabled()) {
      try {
        const alloc = await allocateCreditNoteNumber(
          ret.id,
          orderId,
          ret.received_at ? new Date(ret.received_at) : ret.created_at ? new Date(ret.created_at) : undefined
        )
        creditNoteNumber = alloc.number
        if (!alloc.isNew) {
          logger.info(`[CREDIT-NOTE] Kreeditarve ${alloc.number} tagastusele ${returnId} JUBA väljastatud — ei saada uuesti (idempotentne NO-OP)`)
          return { ok: true, sent: false, credit_note_number: alloc.number, reason: "already_issued" }
        }
        logger.info(`[CREDIT-NOTE] Allokeeritud kreeditarve-number ${alloc.number} tagastusele ${returnId}`)
      } catch (err) {
        const msg = (err as Error).message
        logger.error(`[CREDIT-NOTE] Kreeditarve-numbri allokeerimine KUKKUS (${returnId}): ${msg}`)
        await notifyTelegram(
          `🧾❌ Kreeditarve-numbri allokeerimine KUKKUS tagastusel ${returnId}: ${msg}\n` +
            `Kreeditarve läheb fallback-viitega (KR-#) välja — kontrolli seeriat / väljasta vajadusel uuesti.`
        ).catch(() => {})
      }
    }

    const cn: CreditNoteData = {
      id: ret.id,
      ...(creditNoteNumber ? { credit_note_number: creditNoteNumber } : {}),
      ...(ret.display_id != null ? { return_display_id: ret.display_id } : {}),
      created_at: ret.received_at || ret.created_at || new Date().toISOString(),
      currency_code: o.currency_code,
      items,
      ...(typeof ret.refund_amount === "number" ? { refund_amount: ret.refund_amount } : {}),
      vat_rate: vatRate,
      order: o,
    }

    const num = o.display_id || orderId
    try {
      await sendCreditNote(cn)
      logger.info(`[CREDIT-NOTE] Kreeditarve saadetud — ${creditNoteNumber || `KR-#${ret.display_id ?? returnId}`} (tellimus #${num})`)
      return { ok: true, sent: true, ...(creditNoteNumber ? { credit_note_number: creditNoteNumber } : {}) }
    } catch (err) {
      const msg = (err as Error).message
      logger.error(`[CREDIT-NOTE] Kreeditarve-kiri KUKKUS tagastusel ${returnId} (tellimus #${num}): ${msg}`)
      await notifyTelegram(`🧾❌ Kreeditarve-kiri KUKKUS tagastusel ${returnId} (tellimus #${num}): ${msg}`).catch(() => {})
      return { ok: false, sent: false, ...(creditNoteNumber ? { credit_note_number: creditNoteNumber } : {}), reason: "send_failed" }
    }
  } catch (err) {
    const msg = (err as Error).message
    logger.error(`[CREDIT-NOTE] issueCreditNote KUKKUS (tagastus ${returnId}, tellimus ${orderId}): ${msg}`)
    await notifyTelegram(
      `⚠️❌ Kreeditarve-väljastus KUKKUS ENNE saatmist — tagastus ${returnId}, tellimus ${orderId}: ${msg}`
    ).catch(() => {})
    return { ok: false, sent: false, reason: "handler_error" }
  }
}
