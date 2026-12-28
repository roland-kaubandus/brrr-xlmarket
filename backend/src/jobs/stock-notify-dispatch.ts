/**
 * stock-notify-dispatch — "Teata, kui saabub" (Moodul 10, Tarmo 2026-12-28).
 *
 * Klient jättis ajutiselt-otsas toote lehel teavitus-soovi (xl_stock_notify). See job jookseb
 * perioodiliselt: võtab OOTEL-read (notified_at IS NULL), ristab need Meili `in_stock=true`
 * tõe vastu (sama SSoT mis storefront-kaart + feed), ja saadab ÜHE teate iga nüüd-laos toote
 * soovijale → märgib notified_at (anti-spämm: ei kordu).
 *
 * TÕE-ALLIKAS laoseisule = Meili `in_stock` (stock.ts fetchInStockIds, sama predikaat mis
 * feed-instock.mjs). Meili maas / tühi → FAIL-LOUD (throw) → ootel-read JÄÄVAD ootele, järgmine
 * jooks proovib. Parem kui vale "taas laos" teade.
 *
 * KAITSED:
 *   - STOCK_NOTIFY_ENABLED != "true" → no-op (HARD #6 turvaline vaikeväärtus, nagu newsletter-lipp).
 *   - notified_at täidetakse AINULT kui kiri päriselt saadeti (sent=true) — nagu korvi-meeldetuletus
 *     (blokeeritud/allowlist-väline kiri EI loe teavitatuks → staging'us jääb ootele).
 *   - Üksik rida kukub → skip + jätka (HARD #5 granulaarsus); süsteemne viga (Meili maas / kõik
 *     kukub) → throw → Telegram.
 *
 * In-container scheduled job (lühike txn, oma pg-klient) — EI võta host stack-lukku (HARD #9).
 */
import type { MedusaContainer } from "@medusajs/framework/types"
import {
  makePgClient,
  findPending,
  markNotified,
  getProductTitles,
  cleanupNotified,
} from "../modules/stock-notify/db.js"
import { fetchInStockIds } from "../modules/stock-notify/stock.js"
import { sendBackInStock } from "../lib/email.js"
import { notifyTelegram } from "../lib/telegram.js"

function storefrontBase(): string {
  return (process.env.STORE_URL || "https://xlmarket.ee").trim().replace(/\/+$/, "")
}

export default async function stockNotifyDispatch(container: MedusaContainer) {
  const logger = container.resolve("logger")
  if (process.env.STOCK_NOTIFY_ENABLED !== "true") return // lipp maas → no-op

  const pg = makePgClient()
  try {
    await pg.connect()

    const pending = await findPending(pg)
    if (!pending.length) {
      logger.info("[STOCK-NOTIFY] 0 ootel-soovi")
      return
    }

    // Meili in_stock tõde (fail-loud, kui maas → catch → Telegram, read jäävad ootele).
    const inStock = await fetchInStockIds()

    // Ainult need read, mille toode on NÜÜD laos.
    const due = pending.filter((r) => inStock.has(r.product_id))
    if (!due.length) {
      logger.info(`[STOCK-NOTIFY] ${pending.length} ootel, ükski toode pole veel laos`)
      await cleanupNotified(pg).catch(() => 0)
      return
    }

    // Tootenimed kirja jaoks (üks päring).
    const titles = await getProductTitles([...new Set(due.map((r) => r.product_id))], pg)
    const base = storefrontBase()

    let sent = 0
    let blocked = 0
    const failed: string[] = []

    for (const row of due) {
      try {
        const t = titles.get(row.product_id)
        const et = (row.locale || "et").toLowerCase().startsWith("et")
        const title = (et ? t?.title_et || t?.title : t?.title) || row.handle || "Toode"
        const url = row.handle
          ? `${base}/${encodeURIComponent(row.locale || "et")}/toode/${encodeURIComponent(row.handle)}`
          : base

        const result = await sendBackInStock(row.email, row.locale, title, url)
        if (result.sent) {
          await markNotified(row.id, pg) // AINULT kui päriselt saadeti (anti-spämm + ei kaota ootel staging'us)
          sent++
        } else {
          blocked++ // värav blokeeris (nt staging allowlist) → rida JÄÄB ootele
        }
      } catch (e) {
        // Üksik rida kukkus → skip + jätka (HARD #5), rida jääb ootele.
        failed.push(`${row.id}:${(e as Error).message}`)
      }
    }

    await cleanupNotified(pg).catch(() => 0)

    logger.info(
      `[STOCK-NOTIFY] saadetud=${sent} blokeeritud=${blocked} kukkunud=${failed.length} (ootel kokku ${pending.length})`
    )

    // Nähtavus (HARD #6): teade AINULT kui midagi saadeti või midagi kukkus (mitte spämm iga jooks).
    if (sent > 0) {
      await notifyTelegram(`📦 Taas-laos teade: ${sent} klient${sent === 1 ? "" : "i"} sai "toode saabus" kirja.`).catch(() => {})
    }
    if (failed.length) {
      await notifyTelegram(`📦⚠️ stock-notify: ${failed.length} rida kukkus (skip+jätka): ${failed.slice(0, 5).join(" · ")}`).catch(() => {})
    }
  } catch (err) {
    const msg = (err as Error).message
    logger.error(`[STOCK-NOTIFY] job KUKKUS: ${msg}`)
    await notifyTelegram(`📦❌ stock-notify-dispatch job KUKKUS: ${msg}`).catch(() => {})
  } finally {
    await pg.end()
  }
}

export const config = {
  name: "stock-notify-dispatch",
  schedule: "15 */2 * * *", // iga 2h (min 15) — feed-sync on 4h; reindeks värskendab Meili in_stock
}
