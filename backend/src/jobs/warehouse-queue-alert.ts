/**
 * warehouse-queue-alert — RMA F2 öine lao-järjekorra hoiatus (Tarmo 2026-12-23).
 *
 * HOIATAB Telegramis, kui laos ootel-kaup (dispositsiooniga AGA käitlemata tagastused) ületab läve:
 *   - GRUPI väärtus (hinnanguline cost_net) ≥ RMA_QUEUE_ALERT_EUR (vaikimisi 300 €), VÕI
 *   - mõni rida ootab > RMA_QUEUE_ALERT_DAYS (vaikimisi 60 p).
 *
 * ⛔ RESTOCK EI käivita hoiatust (Tarmo: restock on kuvatud vaates, aga ei ole "kinni-jäänud raha"
 *   samas mõttes — läheb müüki tagasi). Restock-read jäetakse hoiatus-arvestusest välja.
 *
 * ANTI-SPÄMM (HARD RULE #6 nähtavus, mitte spämm): hoiata rea kohta ÜKS kord — `alerted_at IS NULL`.
 *   Hoiatatud read saavad alerted_at=now(). Kui UUS rida tõstab grupi uuesti üle läve → hoiatus
 *   kordub (ainult uute, veel-hoiatamata ridade kohta). Käitlemisel (disposition_done=true) rida
 *   kaob järjekorrast, alerted_at jääb alles (ei nulli).
 *
 * FAIL-LOUD (HARD RULE #5): job kukub → logger.error + Telegram.
 * In-container scheduled job (täis konteineri-env + DATABASE_URL), impordib TS-libe .js-laiendiga.
 *   EI võta host stack-lukku (konteiner-sisene, lühike txn). Väärtus = HINNANG (cost-estimate.ts, "≈").
 */
import type { MedusaContainer } from "@medusajs/framework/types"
import { makePgClient } from "../modules/cms/db.js"
import { notifyTelegram } from "../lib/telegram.js"
import { deriveCostNetCents } from "../lib/cost-estimate.js"

type QueueRow = {
  return_id: string
  order_id: string | null
  disposition: string
  disposition_at: string | null
  alerted_at: string | null
  return_display_id: number | null
  order_display_id: number | null
  product_title: string | null
  line_title: string | null
  quantity: string | number
  gross_cents: string | number
}

const DISP_LABEL: Record<string, string> = {
  outlet: "Outlet",
  remont: "Remonti",
  praak: "Praak / mahakandmine",
  tarnijale: "Tarnijale tagasi",
}

export default async function warehouseQueueAlert(container: MedusaContainer) {
  const logger = container.resolve("logger")
  const thrCents = (Number(process.env.RMA_QUEUE_ALERT_EUR) || 300) * 100
  const thrDays = Number(process.env.RMA_QUEUE_ALERT_DAYS) || 60

  const pg = makePgClient()
  try {
    await pg.connect()

    // Dispositsiooniga AGA käitlemata read. RESTOCK välja (ei ole kinni-jäänud raha mõttes hoiatatav).
    const { rows } = await pg.query<QueueRow>(
      `SELECT rr.return_id, rr.order_id, rr.disposition, rr.disposition_at, rr.alerted_at,
              r.display_id AS return_display_id, o.display_id AS order_display_id,
              oli.product_title, oli.title AS line_title,
              ri.quantity, oli.unit_price AS gross_cents
         FROM xl_return_review rr
         JOIN "return" r ON r.id = rr.return_id AND r.deleted_at IS NULL
         JOIN "order" o ON o.id = rr.order_id
         JOIN return_item ri ON ri.return_id = rr.return_id AND ri.deleted_at IS NULL
         JOIN order_line_item oli ON oli.id = ri.item_id
        WHERE rr.disposition IS NOT NULL AND rr.disposition_done = false
          AND rr.disposition <> 'restock'
        ORDER BY rr.disposition, rr.disposition_at ASC NULLS LAST`
    )

    if (!rows.length) return // tühi järjekord → no-op (vaikne)

    const now = Date.now()
    // Grupeeri saatuse järgi: summa (cost_net hinnang) + read.
    type Agg = { sum: number; rows: Array<{ r: QueueRow; age: number | null; line: number }> }
    const byDisp = new Map<string, Agg>()
    for (const r of rows) {
      const qty = Number(r.quantity) || 0
      const line = deriveCostNetCents(Number(r.gross_cents) || 0) * qty
      const age =
        r.disposition_at != null
          ? Math.floor((now - new Date(r.disposition_at).getTime()) / 86400000)
          : null
      const agg = byDisp.get(r.disposition) || { sum: 0, rows: [] }
      agg.sum += line
      agg.rows.push({ r, age, line })
      byDisp.set(r.disposition, agg)
    }

    // Leia UUED (alerted_at IS NULL) read, mis käivitavad hoiatuse:
    //   grupp üle väärtus-läve VÕI rea vanus üle päeva-läve.
    const toAlert: string[] = [] // return_id-d, mida märkida alerted
    const lines: string[] = []
    for (const [disp, agg] of byDisp) {
      const groupOver = agg.sum >= thrCents
      const fresh = agg.rows.filter((x) => !x.r.alerted_at && (groupOver || (x.age != null && x.age > thrDays)))
      if (!fresh.length) continue
      const label = DISP_LABEL[disp] || disp
      const reasons: string[] = []
      if (groupOver) reasons.push(`väärtus ≈ ${(agg.sum / 100).toFixed(2)} €`)
      const overdue = fresh.filter((x) => x.age != null && x.age > thrDays)
      if (overdue.length) reasons.push(`${overdue.length} rida > ${thrDays} p`)
      lines.push(
        `• ${label}: ${fresh.length} uut ootel-rida (${reasons.join(", ")})` +
          fresh
            .slice(0, 5)
            .map(
              (x) =>
                `\n    – ${x.r.product_title || x.r.line_title || "—"} (tell #${x.r.order_display_id ?? "?"}` +
                `, tag #${x.r.return_display_id ?? "?"}, ≈${(x.line / 100).toFixed(2)} €` +
                `${x.age != null ? `, ${x.age} p` : ""})`
            )
            .join("")
      )
      for (const x of fresh) toAlert.push(x.r.return_id)
    }

    if (!toAlert.length) return // midagi uut läve üle → no-op

    // Märgi hoiatatud (anti-spämm) ENNE Telegrami (kui Telegram kukub, ei spämmi kordusel samu).
    await pg.query(`UPDATE xl_return_review SET alerted_at = now() WHERE return_id = ANY($1::text[])`, [toAlert])

    await notifyTelegram(
      `📦⚠️ Lao-järjekord: ${toAlert.length} uut ootel-rida üle läve ` +
        `(>${thrCents / 100} € grupp / >${thrDays} p):\n${lines.join("\n")}\n\n` +
        `Vaata: /xl-admin/ladu`
    ).catch(() => {})

    logger.info(`[WAREHOUSE-QUEUE-ALERT] hoiatatud ${toAlert.length} rida (${byDisp.size} gruppi kontrollitud)`)
  } catch (err) {
    const msg = (err as Error).message
    logger.error(`[WAREHOUSE-QUEUE-ALERT] job KUKKUS: ${msg}`)
    await notifyTelegram(`📦❌ warehouse-queue-alert job KUKKUS: ${msg}`).catch(() => {})
  } finally {
    await pg.end()
  }
}

export const config = {
  name: "warehouse-queue-alert",
  schedule: "0 7 * * *", // iga päev 07:00 UTC (worker-konteiner, refund-reconcile järel)
}
