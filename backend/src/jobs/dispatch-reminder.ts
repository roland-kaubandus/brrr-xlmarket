/**
 * dispatch-reminder — Moodul 2 erand 2 (Tarmo 2026-12-26).
 *
 * HOIATAB Telegramis, kui tellimus on MAKSTUD AGA X päeva (xl_setting.dispatch_reminder_days,
 * vaikimisi 5) pole TÄIELIKULT väljastatud → "et ükski tellimus ei ununeks poolikuna".
 *
 * MIKS TOORE SQL (mitte query.graph): Medusa v2-s payment_status / fulfillment_status on
 * DEKOREERITUD väljad — neid EI tagasta query.graph ("order" entity annab ainult
 * id/display_id/created_at…) EGA order-mooduli listOrders({select:[...]}) (tõendatud
 * `medusa exec` testiga 2026-12-26). Toorainete arvutus query.graph kaudu kukub samuti:
 * `items.detail.quantity` / `*items` → "Item version is required to load adjustments"
 * (versioonitud order_item tabel, sama pere kui rogue-index intsident), ja `items.quantity`
 * tagastab undefined. Seega loeme OTSE DB-st (job jookseb worker-konteineris, makePgClient):
 *   MAKSTUD           = Σ payment_collection.captured_amount ≥ Σ amount  (ja amount > 0)
 *   TÄIELIKULT VÄLJAST = Σ order_item.fulfilled_quantity ≥ Σ quantity  (jooksev order.version)
 *
 * ANTI-SPÄMM (HARD #6 nähtavus, mitte spämm; nagu warehouse-queue-alert.alerted_at):
 *   hoiata tellimuse kohta ÜKS kord — xl_dispatch_reminder marker (order_id PK, ON CONFLICT
 *   DO NOTHING). Väljastamisel tellimus kaob järjekorrast; marker jääb (ei kordu).
 *
 * FAIL-LOUD (HARD #5): job kukub → logger.error + Telegram. In-container (worker), lühike txn,
 * EI võta host stack-lukku.
 */
import type { MedusaContainer } from "@medusajs/framework/types"
import { makePgClient } from "../modules/cms/db.js"
import { notifyTelegram } from "../lib/telegram.js"

type OverdueRow = {
  id: string
  display_id: number | null
  age_days: number
  qty: number
  fq: number
}

export default async function dispatchReminder(container: MedusaContainer) {
  const logger = container.resolve("logger")
  const pg = makePgClient()
  try {
    await pg.connect()

    // (1) Päevade läve seadest (SSoT xl_setting; puudub → 5).
    let days = 5
    try {
      const { rows } = await pg.query<{ value_text: string }>(
        `SELECT value_text FROM xl_setting WHERE key = 'dispatch_reminder_days'`
      )
      const n = Number(rows[0]?.value_text)
      if (Number.isFinite(n) && n > 0) days = Math.floor(n)
    } catch {
      /* xl_setting puudu → vaikimisi 5 */
    }
    const cutoffIso = new Date(Date.now() - days * 86400000).toISOString()

    // (2) Makstud + vanemad kui lävi + mitte täielikult väljastatud (toore SQL, vt faili-päis).
    const { rows: overdue } = await pg.query<OverdueRow>(
      `WITH paid AS (
         SELECT opc.order_id,
                SUM(pc.amount)          AS amount,
                SUM(pc.captured_amount) AS captured
         FROM order_payment_collection opc
         JOIN payment_collection pc
           ON pc.id = opc.payment_collection_id AND pc.deleted_at IS NULL
         WHERE opc.deleted_at IS NULL
         GROUP BY opc.order_id
       ),
       disp AS (
         SELECT oi.order_id,
                SUM(oi.quantity)          AS qty,
                SUM(oi.fulfilled_quantity) AS fq
         FROM order_item oi
         JOIN "order" o ON o.id = oi.order_id AND o.version = oi.version
         WHERE oi.deleted_at IS NULL
         GROUP BY oi.order_id
       )
       SELECT o.id,
              o.display_id,
              EXTRACT(DAY FROM (now() - o.created_at))::int AS age_days,
              d.qty::int AS qty,
              d.fq::int  AS fq
       FROM "order" o
       JOIN paid p ON p.order_id = o.id
       JOIN disp d ON d.order_id = o.id
       WHERE o.deleted_at IS NULL
         AND o.created_at < $1
         AND p.amount > 0 AND p.captured >= p.amount
         AND d.qty > 0 AND d.fq < d.qty
       ORDER BY o.created_at ASC
       LIMIT 1000`,
      [cutoffIso]
    )

    if (!overdue.length) {
      logger.info(`[DISPATCH-REMINDER] 0 ületähtaegset (lävi ${days} p)`)
      return
    }

    // (3) Anti-spämm: hoiata ainult veel-hoiatamata. INSERT ON CONFLICT DO NOTHING → uued.
    const fresh: OverdueRow[] = []
    for (const o of overdue) {
      const r = await pg.query(
        `INSERT INTO xl_dispatch_reminder (order_id, display_id) VALUES ($1, $2)
           ON CONFLICT (order_id) DO NOTHING`,
        [o.id, o.display_id ?? null]
      )
      if ((r.rowCount ?? 0) > 0) fresh.push(o)
    }
    if (!fresh.length) {
      logger.info(`[DISPATCH-REMINDER] ${overdue.length} ületähtaegset, kõik juba hoiatatud`)
      return
    }

    const lines = fresh
      .slice(0, 20)
      .map((o) => {
        const st = o.fq > 0 ? `osaliselt väljastatud (${o.fq}/${o.qty})` : "väljastamata"
        return `  • #${o.display_id ?? o.id.slice(-8)} — ${o.age_days} p, ${st}`
      })
      .join("\n")

    await notifyTelegram(
      `⏰ Väljastamise meeldetuletus: ${fresh.length} makstud tellimus${fresh.length === 1 ? "" : "t"} ` +
        `> ${days} p pole täielikult väljastatud:\n${lines}` +
        (fresh.length > 20 ? `\n  … ja veel ${fresh.length - 20}` : "") +
        `\n\nVaata: /xl-admin/tellimused`
    ).catch(() => {})

    logger.info(
      `[DISPATCH-REMINDER] hoiatatud ${fresh.length} tellimust (${overdue.length} ületähtaegset kokku, lävi ${days} p)`
    )
  } catch (err) {
    const msg = (err as Error).message
    logger.error(`[DISPATCH-REMINDER] job KUKKUS: ${msg}`)
    await notifyTelegram(`⏰❌ dispatch-reminder job KUKKUS: ${msg}`).catch(() => {})
  } finally {
    await pg.end()
  }
}

export const config = {
  name: "dispatch-reminder",
  schedule: "0 8 * * *", // iga päev 08:00 UTC (worker, warehouse-queue-alert järel)
}
