/**
 * dispatch-reminder — Moodul 2 erand 2 (Tarmo 2026-12-26).
 *
 * HOIATAB Telegramis, kui tellimus on MAKSTUD AGA X päeva (xl_setting.dispatch_reminder_days,
 * vaikimisi 5) pole TÄIELIKULT väljastatud → "et ükski tellimus ei ununeks poolikuna".
 *
 * MIKS TOORE SQL (mitte query.graph): Medusa v2-s makstud/väljastatud staatus on
 * DEKOREERITUD — query.graph ega order-mooduli listOrders ei anna neid, ja kogus tuleb
 * undefined (versioonitud tabel, sama pere kui rogue-index intsident). Tõendatud
 * `medusa exec`-iga 2026-12-26. SQL (ületähtaegsete lugemine: makstud AGA väljastamata)
 * elab ÜHES jagatud SSoT-moodulis `lib/order-status.ts` — see job ainult KUTSUB
 * `listOverdueDispatchOrders`, ei kirjuta oma SQL-i. Job jookseb worker-konteineris
 * (makePgClient), lühike txn, EI võta host stack-lukku.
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
import {
  listOverdueDispatchOrders,
  type OverdueDispatchRow as OverdueRow,
} from "../lib/order-status.js"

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

    // (2) Makstud + vanemad kui lävi + mitte täielikult väljastatud.
    //     SQL SSoT = order-status.ts (dekoreeritud väljade toore-SQL; vt faili-päist).
    const overdue = await listOverdueDispatchOrders(pg, cutoffIso)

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
