import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { Modules } from "@medusajs/framework/utils"
import { Client } from "pg"
import { sendInvoice, sendOrderConfirmation, sendAdminOrderNotification, type OrderData } from "../lib/email.js"
import { allocateInvoiceNumber, invoiceSeriesEnabled } from "../lib/invoice-number.js"
import { notifyTelegram } from "../lib/telegram.js"
import { recordPurchaseConsent, markCartsCompletedByEmail } from "../modules/newsletter/db.js"
import { shouldRecordPurchaseConsent } from "../modules/newsletter/logic.js"
import { snapshotOrderLineCost, type LineInput } from "../lib/order-cost-snapshot.js"

export default async function orderPlacedHandler({
  event,
  container,
}: SubscriberArgs<{ id: string }>) {
  const orderId = event.data.id
  const logger = container.resolve("logger")

  try {
    const query = container.resolve("query")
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
        "items.product.metadata", // title_et → arve kuvab tootenime tellimuse keeles (#1)
        "shipping_address.*",
        "billing_address.*", // arve-ostja aadress + ettevõtte-väljad (#2)
        "payment_collections.*",
      ],
      filters: { id: orderId },
    })

    if (!order) {
      logger.warn(`[EMAIL] Order ${orderId} not found`)
      return
    }

    // Flatten title_et items.product.metadata-st rea-tasandile (arve-vaade loeb it.title_et).
    const o = order as unknown as OrderData & {
      items: (OrderData["items"][number] & { product?: { metadata?: Record<string, unknown> } })[]
    }
    for (const it of o.items || []) {
      const et = it.product?.metadata?.title_et
      if (typeof et === "string" && et.trim()) it.title_et = et.trim()
    }

    // D3: arve-number XL-AAAA-NNNNN — allokeeri makse kinnitamisel (lipu taga, vaikimisi VÄLJAS).
    // Lünkadeta + idempotent (vt invoice-number.ts). Allokeerimis-viga EI blokeeri kirja:
    // arve läheb #N-fallback'iga välja, Telegram hoiatab (fail-loud) → Tarmo saab vajadusel uuesti väljastada.
    if (invoiceSeriesEnabled()) {
      try {
        const invNo = await allocateInvoiceNumber(o.id, o.created_at ? new Date(o.created_at) : undefined)
        o.invoice_number = invNo
        // Kinnista order.metadata'sse (püsiv — reissue/admin-vaade loeb sama numbrit ilma loendurita).
        const orderModule = container.resolve(Modules.ORDER)
        await orderModule.updateOrders(o.id, {
          metadata: { ...(o.metadata || {}), invoice_number: invNo },
        })
        logger.info(`[INVOICE] Allocated invoice number ${invNo} for order ${orderId}`)
      } catch (err) {
        const msg = (err as Error).message
        logger.error(`[INVOICE] Invoice number allocation FAILED for ${orderId}: ${msg}`)
        await notifyTelegram(
          `🧾❌ Arve-numbri allokeerimine KUKKUS tellimusel ${orderId}: ${msg}\n` +
            `Arve läks #N-fallback'iga välja — kontrolli seeriat / väljasta vajadusel uuesti.`
        ).catch(() => {})
      }
    }

    // ISESEISVAD KIRJAD (Tarmo 2026-11-07, HARD RULE #6 nähtavus + fail-loud):
    // kinnitus / admin-teade / arve — IGAÜKS oma try/catch. Ühe kirja viga EI tohi peatada teisi
    // (varem olid kõik ÜHES try/catch-is → esimene viga tappis ülejäänud + Telegram EI läinud välja).
    // Iga viga → logi tellimuse numbriga + Telegram (best-effort). Ükski ei re-throw'i.
    const num = o.display_id || orderId
    let ok = 0
    const fail: string[] = []

    try {
      await sendOrderConfirmation(o as OrderData)
      ok++
    } catch (err) {
      const msg = (err as Error).message
      fail.push("kinnitus")
      logger.error(`[EMAIL] Kinnituskiri KUKKUS tellimusel #${num} (${orderId}): ${msg}`)
      await notifyTelegram(`📧❌ Kinnituskiri KUKKUS tellimusel #${num}: ${msg}`).catch(() => {})
    }

    try {
      await sendAdminOrderNotification(o as OrderData)
      ok++
    } catch (err) {
      const msg = (err as Error).message
      fail.push("admin-teade")
      logger.error(`[EMAIL] Admin-teade KUKKUS tellimusel #${num} (${orderId}): ${msg}`)
      await notifyTelegram(`📧❌ Admin-teade KUKKUS tellimusel #${num}: ${msg}`).catch(() => {})
    }

    try {
      await sendInvoice(o as OrderData)
      ok++
    } catch (err) {
      const msg = (err as Error).message
      fail.push("arve")
      logger.error(`[EMAIL] Arve-kiri KUKKUS tellimusel #${num} (${orderId}): ${msg}`)
      await notifyTelegram(`🧾❌ Arve-kiri KUKKUS tellimusel #${num}: ${msg}`).catch(() => {})
    }

    if (fail.length) {
      logger.warn(`[EMAIL] Tellimus #${num}: ${ok}/3 kirja saadetud, KUKKUS: ${fail.join(", ")}`)
    } else {
      logger.info(`[EMAIL] Tellimus #${num}: kõik 3 kirja (kinnitus + admin + arve) saadetud`)
    }

    // OSTJA soft opt-in (Pakett 2 osa A, ESS §103¹) + korvi-meeldetuletuse peatus.
    // Oma try/catch — nõusoleku/korvi-viga EI tohi mõjutada tellimust ega kirju (fail-loud Telegram).
    //  - marketing_opt_out='1' (ostja märkis "ei soovi pakkumisi") → soft opt-in VAHELE.
    //  - muidu recordPurchaseConsent (DB-tasandi KEELDUDE-värav: unsubscribed → null, ei taasliitu).
    //  - korvi-read ALATI completed (tellimus lõpule → meeldetuletust ei saadeta), opt-out'ist sõltumata.
    try {
      // Kogumis-lipp (sama SSoT mis subscribe-route) — enne go-live'i EI koguta ostu-nõusolekut.
      const collectionOn = process.env.NEWSLETTER_COLLECTION_ENABLED === "true"
      const email = typeof o.email === "string" ? o.email.trim() : ""
      if (collectionOn && email) {
        const meta = (o.metadata || {}) as Record<string, unknown>
        const optedOut = String(meta.marketing_opt_out || "") === "1"
        const locale = typeof meta.locale === "string" ? meta.locale : "et"
        const customerId = (order as unknown as { customer_id?: string | null }).customer_id ?? null

        // Ülemised väravad PUHTA predikaadiga (SSoT, testitav); unsubscribed-suppression on DB-s.
        if (shouldRecordPurchaseConsent({ collectionEnabled: collectionOn, email, optedOut })) {
          const row = await recordPurchaseConsent({ email, locale, customerId })
          if (row) logger.info(`[NEWSLETTER] Ostja lisatud (purchase) #${num}`)
          else logger.info(`[NEWSLETTER] Ostja VAHELE (loobunud/suppressed) #${num}`)
        } else {
          logger.info(`[NEWSLETTER] Ostja märkis opt-out, soft opt-in vahele #${num}`)
        }

        // Korvi-read ALATI completed (tellimus lõpule → meeldetuletust ei saadeta), opt-out'ist sõltumata.
        const stopped = await markCartsCompletedByEmail(email)
        if (stopped) logger.info(`[CART] ${stopped} korvi completed (tellimus #${num})`)
      }
    } catch (err) {
      const msg = (err as Error).message
      logger.error(`[NEWSLETTER] Ostu-nõusolek/korvi-peatus KUKKUS #${num} (${orderId}): ${msg}`)
      await notifyTelegram(`📬❌ Ostu-nõusolek/korvi-peatus KUKKUS tellimusel #${num}: ${msg}`).catch(() => {})
    }

    // cost_net SNAPSHOT (Tarmo 2026-12-23, HARD RULE #5 — sama transform mis backfill).
    // Jäädvusta tellimuse-hetke kulu/marginaal/tarnija/supplier_sku/hinnareegli-versioon reale
    // (külmutatud, ei triivi ümber-hinnastamisel). Oma try/catch + fail-loud: snapshot-viga EI
    // tohi mõjutada tellimust ega kirju. skipExisting=true → idempotent (event re-delivery).
    try {
      const lines: LineInput[] = (o.items || [])
        .filter((it) => it && (it as { id?: string }).id)
        .map((it) => {
          const line = it as unknown as { id: string; variant_id?: string | null; unit_price?: number | string | null; quantity?: number | null }
          return {
            line_item_id: String(line.id),
            order_id: o.id,
            variant_id: line.variant_id ? String(line.variant_id) : null,
            sell_gross_cents: line.unit_price != null ? Math.round(Number(line.unit_price)) : null,
            quantity: line.quantity != null ? Number(line.quantity) : null,
          }
        })
      if (lines.length && process.env.DATABASE_URL) {
        const pg = new Client({ connectionString: process.env.DATABASE_URL })
        await pg.connect()
        try {
          // feedLookup: uus tellimus → salvesta tarnija feed'i PÄRIS ostuhind (⤓ feed-hind), mitte tagasiarvutus.
          const r = await snapshotOrderLineCost(pg, lines, { skipExisting: true, feedLookup: true })
          logger.info(`[COST-SNAPSHOT] Tellimus #${num}: ${r.written} rida (täpne ${r.exact}, ≈ ${r.estimated}, vahele ${r.skipped})`)
        } finally {
          await pg.end()
        }
      }
    } catch (err) {
      const msg = (err as Error).message
      logger.error(`[COST-SNAPSHOT] Kulu-snapshot KUKKUS #${num} (${orderId}): ${msg}`)
      await notifyTelegram(`💰❌ Kulu-snapshot KUKKUS tellimusel #${num}: ${msg}`).catch(() => {})
    }

    // OUTLET edasimüügi-seos (Tarmo 2026-12-29, lisa #3). Kui tellimus sisaldab Outlet-toodet
    // (product.metadata.outlet=true), märgi xl_outlet_listing-reale sold_at + sale_order_id +
    // akumuleeri resale_gross_cents (partii müüakse ühik-haaval → summeeri). Aruanne (xl-report.ts)
    // loeb need → resaleRevenue auto-täitub. Oma try/catch + fail-loud; tabel võib puududa (enne 033).
    try {
      const outletLines = (o.items || [])
        .map((it) => it as unknown as { product_id?: string | null; product?: { metadata?: Record<string, unknown> | null } | null; unit_price?: number | string | null; quantity?: number | null })
        .filter((it) => it.product_id && it.product?.metadata && (it.product.metadata as Record<string, unknown>).outlet)
        .map((it) => ({
          product_id: String(it.product_id),
          delta_cents: Math.round(Number(it.unit_price ?? 0)) * (it.quantity != null ? Number(it.quantity) : 1),
        }))
        .filter((l) => l.delta_cents > 0)
      if (outletLines.length && process.env.DATABASE_URL) {
        const pg = new Client({ connectionString: process.env.DATABASE_URL })
        await pg.connect()
        try {
          let stamped = 0
          for (const l of outletLines) {
            const res = await pg.query(
              `UPDATE xl_outlet_listing
                  SET sold_at = COALESCE(sold_at, now()),
                      sale_order_id = COALESCE(sale_order_id, $2),
                      resale_gross_cents = COALESCE(resale_gross_cents, 0) + $3,
                      updated_at = now()
                WHERE outlet_product_id = $1 AND undone_at IS NULL`,
              [l.product_id, o.id, l.delta_cents]
            )
            stamped += res.rowCount || 0
          }
          if (stamped) {
            logger.info(`[OUTLET-RESALE] Tellimus #${num}: ${stamped} Outlet-kuulutust märgitud müüduks`)
            await notifyTelegram(`🏷 Outlet-toode müüdud (tellimus #${num}, ${stamped} kuulutust)`).catch(() => {})
          }
        } finally {
          await pg.end()
        }
      }
    } catch (err) {
      const msg = (err as Error).message
      logger.error(`[OUTLET-RESALE] Outlet edasimüügi-seos KUKKUS #${num} (${orderId}): ${msg}`)
      await notifyTelegram(`🏷❌ Outlet edasimüügi-seos KUKKUS tellimusel #${num}: ${msg}`).catch(() => {})
    }
  } catch (err) {
    // Väline catch = ootamatu viga ENNE kirja-samme (nt query/graph). Kirja-vead püütakse ülal.
    const msg = (err as Error).message
    logger.error(`[EMAIL] order.placed handler KUKKUS (${orderId}) enne kirja-samme: ${msg}`)
    await notifyTelegram(`⚠️❌ order.placed handler KUKKUS tellimusel ${orderId} ENNE kirja-samme: ${msg}`).catch(() => {})
  }
}

export const config: SubscriberConfig = {
  event: "order.placed",
}
