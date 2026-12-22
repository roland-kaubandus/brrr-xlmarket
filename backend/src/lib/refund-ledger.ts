import { makePgClient } from "../modules/cms/db.js"
import { MontonioClient, type MontonioEnv, type MontonioRefundResponse } from "../modules/montonio/lib/client.js"

/**
 * REFUND-LEDGER — raha-tagastuste SSoT (B.6 refund-turvalisus, Tarmo 2026-12-19).
 *
 * ⭐ EESMÄRK: ükski raha ei liigu topelt. Iga refund = ÜKS rida `montonio_refund`, võtmega
 *   `idempotencyKey` (= refund-PÄRINGU ID: tagastuse return_id VÕI eraldi hüvitise ID).
 *
 * KAKS KAITSEKIHTI (topelt-kindlus):
 *   1. Meie ledger — sama võti juba pending/confirmed → NO-OP (ei kutsu Montonio't uuesti).
 *   2. Montonio ISE — sama idempotencyKey samale order'ile → 400 → `duplicate:true` (ei viska).
 *
 * KRAHHI-OHUTUS (Tarmo (d): "katkestus poolel teel → kordus ei tee teist"):
 *   FAAS 1 märgib rea 'pending' + COMMIT ENNE Montonio-kutset → claim on püsiv.
 *   Protsess sureb kutse ajal → kordus näeb 'pending' → NO-OP (EI topelt-refundi).
 *   Alakompenseerimise (claim tehtud, aga kutse ei jõudnud) lahendab reconcile (refund-reconcile.mjs):
 *   Montonio tõe vastu → re-drive sama võtmega (Montonio dedup → ikka 1 refund).
 *
 * SSoT: iga refund-tee (auto-refund tagastusel, admini käsitsi-hüvitis) KUTSUB `performRefund`.
 *   Keegi EI kutsu `client.refundOrder` otse — ainult läbi selle ledgeri.
 */

export type RefundStatus = "pending" | "confirmed" | "failed"

export interface RefundInput {
  /** refund-päringu ID — STABIILNE per loogiline refund (return_id | hüvitise ID). */
  idempotencyKey: string
  /** Montonio order uuid (= makse). */
  paymentUuid: string
  /** summa MINOR units (sendid) — Medusa-ühtsus. */
  amountCents: number
  orderId?: string
  currency?: string
  /** 'return' | 'goodwill' | vms — logi + reconcile kontekst. */
  reason?: string
  actorEmail?: string
  actorRole?: string
}

export interface RefundResult {
  status: RefundStatus
  /** true = ledger nägi juba pending/confirmed rida → NO-OP (teist refundi EI tehtud). */
  alreadyDone: boolean
  montonioRefundUuid?: string
  /** true = Montonio dedup (400 sama võti) → raha juba liigub/liikus. */
  duplicate?: boolean
  error?: string
}

/** Väline refund-kutse (DI testide jaoks). Vaikimisi = päris Montonio klient env-ist. */
export type RefundFn = (
  paymentUuid: string,
  amountMajor: number,
  currency: string,
  idempotencyKey: string
) => Promise<MontonioRefundResponse>

function defaultRefundFn(): RefundFn {
  const client = new MontonioClient({
    accessKey: process.env.MONTONIO_ACCESS_KEY || "",
    secretKey: process.env.MONTONIO_SECRET_KEY || "",
    environment: (process.env.MONTONIO_ENV as MontonioEnv) || "sandbox",
  })
  return (uuid, amountMajor, currency, idemKey) => client.refundOrder(uuid, amountMajor, currency, idemKey)
}

type PgClient = ReturnType<typeof makePgClient>

let schemaReady = false
async function ensureSchema(client: PgClient): Promise<void> {
  // SSoT on migration 016; see on dev-mugavuse varukaitse (idempotentne IF NOT EXISTS).
  if (schemaReady) return
  await client.query(`
    CREATE TABLE IF NOT EXISTS montonio_refund (
      idempotency_key      text PRIMARY KEY,
      order_id             text,
      payment_uuid         text NOT NULL,
      amount_cents         int  NOT NULL,
      currency             text NOT NULL DEFAULT 'EUR',
      reason               text,
      status               text NOT NULL DEFAULT 'pending',
      montonio_refund_uuid text,
      montonio_response    jsonb,
      error                text,
      created_at           timestamptz NOT NULL DEFAULT now(),
      updated_at           timestamptz NOT NULL DEFAULT now(),
      confirmed_at         timestamptz
    )`)
  schemaReady = true
}

/** Best-effort äri-tegevuse logi (xl_admin_action_log). EI murra refundi, kui logi ebaõnnestub. */
async function logAction(
  client: PgClient,
  input: RefundInput,
  action: string,
  detail: Record<string, unknown>,
  channel = "api"
): Promise<void> {
  try {
    await client.query(
      `INSERT INTO xl_admin_action_log (actor_email, actor_role, channel, action, entity_type, entity_id, detail)
       VALUES ($1,$2,$3,$4,'refund',$5,$6::jsonb)`,
      [
        input.actorEmail || "refund-ledger@xlmarket.ee",
        input.actorRole || "system",
        channel,
        action,
        input.idempotencyKey,
        JSON.stringify({ order_id: input.orderId, payment_uuid: input.paymentUuid, reason: input.reason, ...detail }),
      ]
    )
  } catch {
    /* logi ei tohi refundi murda */
  }
}

/**
 * Teosta (või tagasta olemasolev) refund — idempotentne. Sama `idempotencyKey` kordus → NO-OP.
 * @param refundFn testide jaoks sisestatav väline kutse (vaikimisi päris Montonio klient).
 */
export async function performRefund(input: RefundInput, refundFn?: RefundFn): Promise<RefundResult> {
  if (!input.idempotencyKey) throw new Error("performRefund: idempotencyKey on kohustuslik")
  if (!input.paymentUuid) throw new Error("performRefund: paymentUuid on kohustuslik")
  if (!(input.amountCents > 0)) throw new Error("performRefund: amountCents peab olema > 0")

  const currency = (input.currency || "EUR").toUpperCase()
  const doRefund = refundFn || defaultRefundFn()
  const client = makePgClient()
  try {
    await client.connect()
    await ensureSchema(client)

    // ===== FAAS 1 — idempotentne claim (rea-lukk serialiseerib samaaegsed kutsed) =====
    await client.query("BEGIN")
    const existing = await client.query<{ status: RefundStatus; montonio_refund_uuid: string | null }>(
      "SELECT status, montonio_refund_uuid FROM montonio_refund WHERE idempotency_key = $1 FOR UPDATE",
      [input.idempotencyKey]
    )
    if (existing.rows[0]) {
      const st = existing.rows[0].status
      if (st === "pending" || st === "confirmed") {
        await client.query("COMMIT")
        // NO-OP: sama päring juba töös/tehtud → EI teist refundi.
        return { status: st, alreadyDone: true, montonioRefundUuid: existing.rows[0].montonio_refund_uuid || undefined }
      }
      // st === 'failed' → luba uuesti-proovi: taasta 'pending'.
      await client.query(
        "UPDATE montonio_refund SET status='pending', error=NULL, updated_at=now() WHERE idempotency_key=$1",
        [input.idempotencyKey]
      )
    } else {
      await client.query(
        `INSERT INTO montonio_refund (idempotency_key, order_id, payment_uuid, amount_cents, currency, reason, status)
         VALUES ($1,$2,$3,$4,$5,$6,'pending')`,
        [input.idempotencyKey, input.orderId || null, input.paymentUuid, input.amountCents, currency, input.reason || null]
      )
    }
    await client.query("COMMIT") // claim PÜSIV enne välist kutset → krahhi-ohutus

    // ===== FAAS 2 — Montonio refund-kutse =====
    let resp: MontonioRefundResponse
    try {
      resp = await doRefund(input.paymentUuid, input.amountCents / 100, currency, input.idempotencyKey)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      await client.query(
        "UPDATE montonio_refund SET status='failed', error=$2, updated_at=now() WHERE idempotency_key=$1",
        [input.idempotencyKey, msg.slice(0, 500)]
      )
      await logAction(client, input, "refund.fail", { error: msg.slice(0, 300) })
      return { status: "failed", alreadyDone: false, error: msg }
    }

    // Edu (sh duplicate = Montonio teadis juba võtit → raha liigub). Jääb 'pending' kuni webhook SUCCESSFUL.
    await client.query(
      `UPDATE montonio_refund
         SET montonio_refund_uuid = COALESCE($2, montonio_refund_uuid),
             montonio_response    = $3::jsonb,
             updated_at           = now()
       WHERE idempotency_key = $1`,
      [input.idempotencyKey, resp.uuid || null, JSON.stringify(resp)]
    )
    await logAction(client, input, "refund.issue", {
      amount_cents: input.amountCents,
      currency,
      montonio_status: resp.status,
      duplicate: !!resp.duplicate,
    })
    return {
      status: "pending",
      alreadyDone: false,
      montonioRefundUuid: resp.uuid,
      duplicate: !!resp.duplicate,
    }
  } finally {
    await client.end()
  }
}

/**
 * Registreerib MANUAALSE refundi ootele-kande (Montonio makse puudub, nt pangaülekanne) —
 * et kreeditarve ⟺ refund PAARIREEGEL (Tarmo 2026-12-22, punkt 3) püsiks: iga kreeditarvega
 * käib refund-rida. Manuaalne rida: status='pending', reason='manual', payment_uuid='manual'.
 * Admin tagastab raha käsitsi ja märgib rea confirmed (refund-reconcile raporteerib vananenud
 * manuaal-ootel read). Idempotentne: sama võti olemas → NO-OP (ei kirjuta üle).
 */
export async function recordManualRefundPending(input: {
  idempotencyKey: string
  orderId?: string
  amountCents: number
  currency?: string
  reason?: string
}): Promise<{ created: boolean }> {
  if (!input.idempotencyKey) throw new Error("recordManualRefundPending: idempotencyKey on kohustuslik")
  if (!(input.amountCents > 0)) throw new Error("recordManualRefundPending: amountCents peab olema > 0")
  const currency = (input.currency || "EUR").toUpperCase()
  const client = makePgClient()
  try {
    await client.connect()
    await ensureSchema(client)
    const { rowCount } = await client.query(
      `INSERT INTO montonio_refund (idempotency_key, order_id, payment_uuid, amount_cents, currency, reason, status)
       VALUES ($1,$2,'manual',$3,$4,$5,'pending')
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [input.idempotencyKey, input.orderId || null, input.amountCents, currency, input.reason || "manual"]
    )
    return { created: (rowCount ?? 0) > 0 }
  } finally {
    await client.end()
  }
}

export interface RefundWebhookPayload {
  refundUuid?: string
  refundStatus?: string // PENDING | PROCESSING | SUCCESSFUL | REJECTED | CANCELED
  refundStatusDescription?: string | null
  refundAmount?: number // major units
  orderUuid?: string
}

/**
 * Rakenda Montonio refund-webhook ledgerile: SUCCESSFUL → confirmed, REJECTED/CANCELED → failed,
 * PENDING/PROCESSING → jääb pending (salvesta vastus). Tagasta kas rida leiti.
 * Sobitus: esmalt montonio_refund_uuid = refundUuid; muidu viimane pending rida payment_uuid=orderUuid.
 */
export async function applyRefundWebhook(payload: RefundWebhookPayload): Promise<{ matched: boolean; idempotencyKey?: string }> {
  const status = String(payload.refundStatus || "").toUpperCase()
  const client = makePgClient()
  try {
    await client.connect()
    await ensureSchema(client)
    await client.query("BEGIN")

    // 1) sobita refundUuid järgi
    let row = payload.refundUuid
      ? (await client.query<{ idempotency_key: string; order_id: string | null; payment_uuid: string }>(
          "SELECT idempotency_key, order_id, payment_uuid FROM montonio_refund WHERE montonio_refund_uuid = $1 FOR UPDATE",
          [payload.refundUuid]
        )).rows[0]
      : undefined

    // 2) fallback: viimane pending rida selle order'i kohta (nt kui FAAS 2 vastuses puudus uuid)
    if (!row && payload.orderUuid) {
      row = (await client.query<{ idempotency_key: string; order_id: string | null; payment_uuid: string }>(
        `SELECT idempotency_key, order_id, payment_uuid FROM montonio_refund
          WHERE payment_uuid = $1 AND status = 'pending'
          ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [payload.orderUuid]
      )).rows[0]
    }

    if (!row) {
      await client.query("COMMIT")
      return { matched: false }
    }

    let newStatus: RefundStatus = "pending"
    if (status === "SUCCESSFUL") newStatus = "confirmed"
    else if (status === "REJECTED" || status === "CANCELED") newStatus = "failed"

    await client.query(
      `UPDATE montonio_refund
         SET status               = $2,
             montonio_refund_uuid  = COALESCE(montonio_refund_uuid, $3),
             montonio_response     = $4::jsonb,
             error                 = $5,
             confirmed_at          = CASE WHEN $2 = 'confirmed' THEN now() ELSE confirmed_at END,
             updated_at            = now()
       WHERE idempotency_key = $1`,
      [
        row.idempotency_key,
        newStatus,
        payload.refundUuid || null,
        JSON.stringify(payload),
        newStatus === "failed" ? String(payload.refundStatusDescription || status) : null,
      ]
    )
    await client.query("COMMIT")

    await logAction(
      client,
      { idempotencyKey: row.idempotency_key, paymentUuid: row.payment_uuid, orderId: row.order_id || undefined } as RefundInput,
      newStatus === "confirmed" ? "refund.confirm" : newStatus === "failed" ? "refund.fail" : "refund.update",
      { montonio_status: status, description: payload.refundStatusDescription || undefined },
      "webhook"
    )
    return { matched: true, idempotencyKey: row.idempotency_key }
  } finally {
    await client.end()
  }
}
