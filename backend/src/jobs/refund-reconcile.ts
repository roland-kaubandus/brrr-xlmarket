/**
 * refund-reconcile — igapäevane raha-tagastuste lepitus (B.6 refund-turvalisus, Tarmo 2026-12-19 (c)).
 *
 * VÕRDLEB Montonio refundid vs meie ledger (`montonio_refund`) → ERINEVUS → Telegram.
 *   SSoT: ledger (performRefund) + webhook (service.ts). Reconcile on TURVAVÕRK (HARD RULE #6) —
 *   püüab webhook'ist mahajäänud/kinni-jäänud juhud + tuvastab lahknevused.
 *
 * MIS SE LEPITAB (iga ledger-rea payment_uuid kohta → GET Montonio order → refunds[]):
 *   1. pending + Montonio SUCCESSFUL  → self-heal: ledger confirmed (webhook jäi tulemata).
 *   2. pending + Montonio REJECTED/CANCELED → ledger failed.
 *   3. pending + Montonio-s PUUDUB (vana claim, kutse ei jõudnud) → Telegram (ala-kompenseerimine).
 *   4. Montonio refund, mille idempotencyKey POLE ledgeris (nt portaali-refund) → Telegram.
 *   5. confirmed, aga Montonio seda refundi EI näita → Telegram (lahknevus).
 *
 * In-container scheduled job (nagu abandoned-cart-reminder) — täis konteineri-env (MONTONIO_* +
 *   DATABASE_URL), impordib TS-libe otse. EI võta host stack-lukku (konteiner-sisene, lühikesed txn).
 */
import type { MedusaContainer } from "@medusajs/framework/types"
import { makePgClient } from "../modules/cms/db.js"
import { MontonioClient, type MontonioEnv } from "../modules/montonio/lib/client.js"
import { notifyTelegram } from "../lib/telegram.js"

type LedgerRow = {
  idempotency_key: string
  order_id: string | null
  payment_uuid: string
  amount_cents: number
  status: string
  montonio_refund_uuid: string | null
}

// Montonio major-units → sendid (võrdlus ledgeriga). Ümarda sendi-täpsuseni.
const toCents = (major?: number) => (typeof major === "number" ? Math.round(major * 100) : NaN)

export default async function refundReconcile(container: MedusaContainer) {
  const logger = container.resolve("logger")
  if (!process.env.MONTONIO_ACCESS_KEY || !process.env.MONTONIO_SECRET_KEY) return // pole seadistatud → no-op

  const client = new MontonioClient({
    accessKey: process.env.MONTONIO_ACCESS_KEY,
    secretKey: process.env.MONTONIO_SECRET_KEY,
    environment: (process.env.MONTONIO_ENV as MontonioEnv) || "sandbox",
  })

  const pg = makePgClient()
  const diffs: string[] = []
  let healed = 0
  let failedMarked = 0
  let checked = 0

  try {
    await pg.connect()

    // Vaata kõik AKTIIVSED read: pending (iga vanus) + hiljuti muudetud confirmed (2 päeva aken).
    const { rows } = await pg.query<LedgerRow>(
      `SELECT idempotency_key, order_id, payment_uuid, amount_cents, status, montonio_refund_uuid
         FROM montonio_refund
        WHERE status = 'pending'
           OR (status IN ('confirmed','failed') AND updated_at > now() - interval '2 days')
        ORDER BY payment_uuid`
    )
    // NB: EI return'i siin, kui rows tühi — paari/vastuvõtu-lepitus allpool peab ALATI jooksma
    //   (kreeditarve ILMA ühegi refund-reata jääks muidu tuvastamata).

    // Grupeeri order'i kaupa (üks GET order'i kohta).
    const byOrder = new Map<string, LedgerRow[]>()
    for (const r of rows) {
      const arr = byOrder.get(r.payment_uuid) || []
      arr.push(r)
      byOrder.set(r.payment_uuid, arr)
    }

    for (const [uuid, ledgerRows] of byOrder) {
      checked++
      let order
      try {
        order = await client.getOrder(uuid)
      } catch (err) {
        // SILENT-OK: üksik order ei vasta → skip + logi (HARD RULE #5 granulaarsus), EI peata job'i.
        // Ledger-rida jääb pending → PROOVITAKSE uuesti järgmisel jooksul (06:00 UTC cron), job
        // väljastab lõpus Telegram-kokkuvõtte → ise-paranev, EI ole vaikne andmekadu.
        logger.error(`[REFUND-RECONCILE] getOrder ${uuid} KUKKUS: ${(err as Error).message}`)
        continue
      }
      const montRefunds = order.refunds || []
      // Montonio refundid idempotencyKey järgi (dedup-võti = meie ledger-võti).
      const montByKey = new Map<string, (typeof montRefunds)[number]>()
      for (const mr of montRefunds) if (mr.idempotencyKey) montByKey.set(mr.idempotencyKey, mr)

      const ledgerKeys = new Set(ledgerRows.map((r) => r.idempotency_key))

      // --- Meie ledger-read vs Montonio ---
      for (const row of ledgerRows) {
        const mont = montByKey.get(row.idempotency_key)
        const mStatus = String(mont?.status || "").toUpperCase()

        if (row.status === "pending") {
          if (mStatus === "SUCCESSFUL") {
            await pg.query(
              `UPDATE montonio_refund SET status='confirmed', confirmed_at=now(),
                 montonio_refund_uuid=COALESCE(montonio_refund_uuid,$2), updated_at=now()
               WHERE idempotency_key=$1`,
              [row.idempotency_key, mont?.uuid || null]
            )
            healed++
          } else if (mStatus === "REJECTED" || mStatus === "CANCELED") {
            await pg.query(
              `UPDATE montonio_refund SET status='failed', error=$2, updated_at=now()
               WHERE idempotency_key=$1`,
              [row.idempotency_key, `reconcile: Montonio ${mStatus}`]
            )
            failedMarked++
            diffs.push(`↩️ ${row.idempotency_key}: Montonio ${mStatus} → ledger failed`)
          } else if (!mont) {
            // Claim tehtud, aga Montonio-s pole ühtki selle võtmega refundi → ala-kompenseerimine.
            diffs.push(
              `⚠️ ${row.idempotency_key} (order ${row.order_id || "?"}, ${(row.amount_cents / 100).toFixed(2)}€): ` +
                `ledger pending, AGA Montonio-s PUUDUB refund selle võtmega — raha võib olla tagastamata`
            )
          }
          // mStatus PENDING/PROCESSING → ikka ootel, ok, ei raporteeri.
        } else if (row.status === "confirmed") {
          if (!mont || (mStatus && mStatus !== "SUCCESSFUL")) {
            diffs.push(
              `❗ ${row.idempotency_key}: ledger CONFIRMED, aga Montonio näitab "${mont ? mStatus : "PUUDUB"}" — lahknevus`
            )
          }
        }
      }

      // --- Montonio refundid, mida meie ledgeris POLE (nt portaali-refund) ---
      for (const mr of montRefunds) {
        const key = mr.idempotencyKey || ""
        if (!key || !ledgerKeys.has(key)) {
          diffs.push(
            `🆕 Montonio refund order ${uuid}: key="${key || "(puudub)"}" ${toCents(mr.amount) / 100 || "?"}€ ` +
              `staatus ${mr.status || "?"} — POLE meie ledgeris (portaali-refund?)`
          )
        }
      }
    }

    // --- PAARI-REEGEL + ÜLE-VASTUVÕTU LEPITUS (Tarmo 2026-12-22, #49/#3) ---
    //   Kreeditarve ja raha-tagastus peavad käima KOOS. Trigger 020 (D) jõustab SISSE-kirjutamisel;
    //   see lepitus püüab varasema/välise/katkise seisu (turvavõrk, HARD RULE #6). Read-only.
    const pair: string[] = []

    // (a) Kreeditarve ILMA eduka/ootel refundita (paar katki — raha võib olla tagastamata).
    const cnNoRefund = await pg.query<{ number: string; return_id: string; order_id: string | null }>(
      `SELECT cn.number, cn.return_id, cn.order_id
         FROM credit_note_number cn
        WHERE cn.return_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM montonio_refund mr
             WHERE mr.idempotency_key = cn.return_id AND mr.status IN ('pending','confirmed'))`
    )
    for (const c of cnNoRefund.rows) {
      pair.push(`🧾❌ Kreeditarve ${c.number} (tagastus ${c.return_id}, tellimus ${c.order_id || "?"}): PUUDUB edukas/ootel refund — paar katki, raha võib olla tagastamata`)
    }

    // (b) Edukas/ootel refund ILMA kreeditarveta (ainult tagastus-seotud refundid).
    const refundNoCn = await pg.query<{ idempotency_key: string; order_id: string | null; amount_cents: number; status: string }>(
      `SELECT mr.idempotency_key, mr.order_id, mr.amount_cents, mr.status
         FROM montonio_refund mr
        WHERE mr.status IN ('pending','confirmed')
          AND EXISTS (SELECT 1 FROM "return" r WHERE r.id = mr.idempotency_key)
          AND NOT EXISTS (SELECT 1 FROM credit_note_number cn WHERE cn.return_id = mr.idempotency_key)`
    )
    for (const r of refundNoCn.rows) {
      pair.push(`💶❌ Refund ${r.idempotency_key} (tellimus ${r.order_id || "?"}, ${(r.amount_cents / 100).toFixed(2)}€, ${r.status}): PUUDUB kreeditarve — paar katki`)
    }

    // (c) TOPELT kreeditarve samal tagastusel.
    const dblCn = await pg.query<{ return_id: string; c: string; nums: string }>(
      `SELECT return_id, count(*)::text c, string_agg(number, ', ') nums
         FROM credit_note_number
        WHERE return_id IS NOT NULL
        GROUP BY return_id HAVING count(*) > 1`
    )
    for (const d of dblCn.rows) {
      pair.push(`🧾🧾 TOPELT kreeditarve tagastusel ${d.return_id}: ${d.c}× (${d.nums})`)
    }

    // (d) ÜLE-VASTUVÕTT: vastu võetud kogus > väljastatud kogus (order_item on versioonitud).
    const overRecv = await pg.query<{ order_id: string; item_id: string; fq: number; rrq: number }>(
      `WITH cur AS (
         SELECT DISTINCT ON (item_id) item_id, order_id,
                fulfilled_quantity::int fq, return_received_quantity::int rrq
           FROM order_item ORDER BY item_id, version DESC)
       SELECT order_id, item_id, fq, rrq FROM cur WHERE rrq > fq`
    )
    for (const o of overRecv.rows) {
      pair.push(`📦⚠️ Üle-vastuvõtt tellimus ${o.order_id} (rida ${o.item_id}): vastu võetud ${o.rrq} > väljastatud ${o.fq}`)
    }

    for (const p of pair) diffs.push(p)

    if (healed || failedMarked || diffs.length) {
      console.log(
        `[REFUND-RECONCILE] ${checked} order'it kontrollitud — self-heal ${healed}, failed ${failedMarked}, ` +
          `paari/vastuvõtu-probleeme ${pair.length}, lahknevusi kokku ${diffs.length}`
      )
    }
    // Erinevus → Telegram (Tarmo (c)). Self-heal (pending→confirmed) EI ole erinevus — vaikne.
    if (diffs.length) {
      await notifyTelegram(
        `💸🔎 Refund-lepitus: ${diffs.length} lahknevust (${checked} order'it):\n` + diffs.slice(0, 20).join("\n")
      ).catch(() => {})
    }
  } catch (err) {
    const msg = (err as Error).message
    logger.error(`[REFUND-RECONCILE] job KUKKUS: ${msg}`)
    await notifyTelegram(`💸❌ refund-reconcile job KUKKUS: ${msg}`).catch(() => {})
  } finally {
    await pg.end()
  }
}

export const config = {
  name: "refund-reconcile",
  schedule: "0 6 * * *", // iga päev 06:00 UTC (worker-konteiner)
}
