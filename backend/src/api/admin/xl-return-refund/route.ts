/**
 * /admin/xl-return-refund — B.6 samm 3: RAHA-TAGASTUS tagastusel ("Vastab"=true peal).
 *
 * POST { return_id, actor_email?, actor_role? }
 *   → loe tagastus (refund_amount, received_at, order_id, read) + Montonio makse-uuid
 *   → performRefund({ idempotencyKey = return_id, paymentUuid, amountCents, ... })  [refund-ledger SSoT]
 *
 * VÄRAVAD (kõik kohustuslikud; ei täitu → SKIP + Telegram, EI murra — admin saab käsitsi hüvitada):
 *   1. received_at EI ole NULL  (kaup peab olema saabunud enne raha tagastust)
 *   2. amountCents > 0          (refund_amount VÕI arvutatud summa saadud ridadest)
 *   3. Montonio makse uuid olemas (pp_montonio_montonio makse data.uuid)
 *
 * IDEMPOTENTSUS: idempotencyKey = return_id (Tarmo kinnitus) → sama tagastuse kordus = NO-OP.
 *
 * Auth: teenuskonto (actor_id). Roll + logAction tehakse storefront-proxy's; siin lisaks
 * refund-ledger logib refund.issue/fail xl_admin_action_log'i.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { performRefund } from "../../../lib/refund-ledger.js"
import { notifyTelegram } from "../../../lib/telegram.js"

function makeClient(): Client {
  if (process.env.DATABASE_URL) return new Client({ connectionString: process.env.DATABASE_URL })
  return new Client({
    host: process.env.PGHOST || "localhost",
    port: Number(process.env.PGPORT) || 5435,
    user: process.env.PGUSER || "xlmarket",
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || "xlmarket",
  })
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }

  const body = (req.body || {}) as { return_id?: string; actor_email?: string; actor_role?: string }
  const returnId = String(body.return_id ?? "").trim()
  if (!returnId) {
    res.status(400).json({ ok: false, error: "return_id required" })
    return
  }
  const actorEmail = body.actor_email ? String(body.actor_email).slice(0, 320) : undefined
  const actorRole = body.actor_role ? String(body.actor_role).slice(0, 32) : undefined

  const container = req.scope

  // (1) Loe tagastus: refund_amount + received_at + order_id + read (arvutatud summa fallback).
  let ret: {
    refund_amount?: number
    received_at?: string | null
    order_id?: string
    currency_code?: string
    items?: Array<{ received_quantity?: number; quantity?: number; item?: { unit_price?: number; currency_code?: string } }>
  } | null = null
  try {
    const query = container.resolve("query") as any
    const { data } = await query.graph({
      entity: "return",
      fields: [
        "refund_amount",
        "received_at",
        "order_id",
        "items.received_quantity",
        "items.quantity",
        "items.item.unit_price",
        "items.item.currency_code",
      ],
      filters: { id: returnId },
    })
    ret = data?.[0] || null
  } catch (e) {
    res.status(502).json({ ok: false, error: e instanceof Error ? e.message : "return read failed" })
    return
  }
  if (!ret) {
    res.status(404).json({ ok: false, error: "Tagastust ei leitud" })
    return
  }

  const orderId = ret.order_id || ""

  // VÄRAV 1 — kaup peab olema saabunud.
  if (!ret.received_at) {
    res.json({ ok: true, skipped: true, reason: "not_received", message: "Tagastus pole veel saabunuks märgitud — raha ei tagastata." })
    return
  }

  // Summa: eelista Medusa refund_amount (arvestab osalise/KM/tarne); muidu arvuta saadud ridadest.
  let amountCents = typeof ret.refund_amount === "number" && ret.refund_amount > 0 ? Math.round(ret.refund_amount) : 0
  const currency = (ret.items?.[0]?.item?.currency_code || "EUR").toUpperCase()
  if (!amountCents) {
    for (const ri of ret.items || []) {
      const qty = ri.received_quantity != null && ri.received_quantity > 0 ? ri.received_quantity : ri.quantity ?? 0
      const unit = typeof ri.item?.unit_price === "number" ? ri.item.unit_price : 0
      amountCents += Math.round(unit * qty)
    }
  }

  // VÄRAV 2 — summa > 0.
  if (!(amountCents > 0)) {
    res.json({ ok: true, skipped: true, reason: "zero_amount", message: "Tagastatav summa on 0 — raha ei tagastata." })
    return
  }

  // (2) Montonio makse-uuid (pp_montonio_montonio makse data.uuid selle tellimuse kohta).
  let paymentUuid = ""
  try {
    const c = makeClient()
    await c.connect()
    try {
      const { rows } = await c.query<{ uuid: string | null }>(
        `SELECT (p.data->>'uuid') AS uuid
           FROM payment p
           JOIN payment_collection pc ON pc.id = p.payment_collection_id
           JOIN order_payment_collection opc ON opc.payment_collection_id = pc.id
          WHERE opc.order_id = $1 AND p.provider_id = 'pp_montonio_montonio'
            AND (p.data ? 'uuid')
          ORDER BY p.created_at DESC
          LIMIT 1`,
        [orderId]
      )
      paymentUuid = rows[0]?.uuid || ""
    } finally {
      await c.end()
    }
  } catch (e) {
    res.status(502).json({ ok: false, error: e instanceof Error ? e.message : "payment lookup failed" })
    return
  }

  // VÄRAV 3 — Montonio makse olemas.
  if (!paymentUuid) {
    await notifyTelegram(
      `💸⚠️ Käsitsi-hüvitis vaja — tagastus ${returnId} (tellimus ${orderId}): Montonio makset ei leitud ` +
        `(nt pangaülekanne / pp_system_default). Summa €${(amountCents / 100).toFixed(2)}. Tagasta raha käsitsi.`
    ).catch(() => {})
    res.json({ ok: true, skipped: true, reason: "no_montonio_payment", amount_cents: amountCents, message: "Montonio makset ei leitud — käsitsi-hüvitis vajalik (Telegram saadetud)." })
    return
  }

  // (3) Teosta refund (idempotentne, võti = return_id).
  try {
    const result = await performRefund({
      idempotencyKey: returnId,
      paymentUuid,
      amountCents,
      orderId,
      currency,
      reason: "return",
      actorEmail,
      actorRole,
    })
    res.json({
      ok: true,
      skipped: false,
      status: result.status,
      already_done: result.alreadyDone,
      duplicate: !!result.duplicate,
      amount_cents: amountCents,
      ...(result.error ? { error: result.error } : {}),
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : "refund failed"
    await notifyTelegram(`💸❌ Refund KUKKUS — tagastus ${returnId} (tellimus ${orderId}): ${msg}`).catch(() => {})
    res.status(502).json({ ok: false, error: msg })
  }
}
