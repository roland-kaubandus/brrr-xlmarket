/**
 * supplier-return-alert — Moodul 5 "Tarnijale tagasi" öine hoiatus (Tarmo 2026-12-28).
 *
 * HOIATAB Telegramis, kui tarnija-poolne tagastus on AVATUD (status esitatud/kinnitatud) ja
 *   esitatud rohkem kui SUPPLIER_RETURN_ALERT_DAYS (vaikimisi 30 p) tagasi, lahendamata.
 *   → tarnija pole raha/asendust andnud → raha kinni → vajab järele-pärimist.
 *
 * ANTI-SPÄMM (HARD RULE #6 nähtavus, mitte spämm): hoiata kirje kohta ÜKS kord — `alerted_at IS NULL`.
 *   Hoiatatud kirjed saavad alerted_at=now(). Staatuse muutus (route POST) nullib alerted_at →
 *   uus "avatud" periood saab vajadusel uue hoiatuse. Lahendatud (lahendatud_raha,
 *   lahendatud_asendus, tagasi_lykatud) kaob hoiatus-arvestusest.
 *
 * TABEL PUUDUB (migr 031 jooksmata) → vaikne no-op (EI fail-loud — ootuspärane enne deploy'd).
 * Muu viga → FAIL-LOUD (HARD RULE #5): logger.error + Telegram.
 *
 * In-container scheduled job (täis konteineri-env + DATABASE_URL), impordib TS-libe .js-laiendiga.
 *   EI võta host stack-lukku (konteiner-sisene, lühike txn).
 */
import type { MedusaContainer } from "@medusajs/framework/types"
import { makePgClient } from "../modules/cms/db.js"
import { notifyTelegram } from "../lib/telegram.js"
import { supplierReturnStatusLabel } from "../lib/supplier-return-taxonomy.js"

type Row = {
  return_id: string
  order_id: string | null
  supplier_slug: string
  supplier_return_no: string | null
  status: string
  submitted_at: string | null
  age_days: number | null
  order_display_id: number | null
}

export default async function supplierReturnAlert(container: MedusaContainer) {
  const logger = container.resolve("logger")
  const thrDays = Number(process.env.SUPPLIER_RETURN_ALERT_DAYS) || 30

  const pg = makePgClient()
  try {
    await pg.connect()

    // Avatud (esitatud/kinnitatud) tarnija-tagastused, esitatud > thrDays tagasi, veel hoiatamata.
    // submitted_at NULL (kuupäev sisestamata) EI käivita hoiatust (ei saa vanust arvutada).
    const { rows } = await pg.query<Row>(
      `SELECT sr.return_id, sr.order_id, sr.supplier_slug, sr.supplier_return_no, sr.status,
              sr.submitted_at,
              FLOOR(EXTRACT(EPOCH FROM (now() - sr.submitted_at)) / 86400)::int AS age_days,
              o.display_id AS order_display_id
         FROM xl_supplier_return sr
         LEFT JOIN "order" o ON o.id = sr.order_id
        WHERE sr.status IN ('esitatud','kinnitatud')
          AND sr.alerted_at IS NULL
          AND sr.submitted_at IS NOT NULL
          AND sr.submitted_at < now() - ($1 || ' days')::interval
        ORDER BY sr.submitted_at ASC`,
      [String(thrDays)]
    )

    if (!rows.length) return // no-op (vaikne)

    const toAlert = rows.map((r) => r.return_id)

    // Märgi hoiatatud ENNE Telegrami (anti-spämm: kui Telegram kukub, ei spämmi kordusel samu).
    await pg.query(`UPDATE xl_supplier_return SET alerted_at = now() WHERE return_id = ANY($1::text[])`, [toAlert])

    const lines = rows
      .slice(0, 15)
      .map(
        (r) =>
          `• ${r.supplier_slug} · ${supplierReturnStatusLabel(r.status)}` +
          `${r.supplier_return_no ? ` · nr ${r.supplier_return_no}` : " · nr —"}` +
          ` (tell #${r.order_display_id ?? "?"}, ${r.age_days ?? "?"} p lahendamata)`
      )
      .join("\n")

    await notifyTelegram(
      `↩️⚠️ Tarnija-tagastus: ${toAlert.length} avatud kirje > ${thrDays} p lahendamata ` +
        `(tarnija pole raha/asendust andnud):\n${lines}` +
        `${rows.length > 15 ? `\n… +${rows.length - 15}` : ""}\n\nVaata tellimuse all: /xl-admin/tellimused`
    ).catch(() => {})

    logger.info(`[SUPPLIER-RETURN-ALERT] hoiatatud ${toAlert.length} avatud tarnija-tagastust (> ${thrDays} p)`)
  } catch (err) {
    const msg = (err as Error).message
    // Tabel puudub (migr jooksmata) → vaikne no-op, mitte fail-loud.
    if (/relation .*xl_supplier_return.* does not exist/i.test(msg)) {
      logger.info(`[SUPPLIER-RETURN-ALERT] tabel puudub (migr 031 jooksmata) — skip`)
      return
    }
    logger.error(`[SUPPLIER-RETURN-ALERT] job KUKKUS: ${msg}`)
    await notifyTelegram(`↩️❌ supplier-return-alert job KUKKUS: ${msg}`).catch(() => {})
  } finally {
    await pg.end()
  }
}

export const config = {
  name: "supplier-return-alert",
  schedule: "30 7 * * *", // iga päev 07:30 UTC (warehouse-queue-alert 07:00 järel)
}
