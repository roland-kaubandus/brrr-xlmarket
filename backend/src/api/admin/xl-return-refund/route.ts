/**
 * /admin/xl-return-refund — B.6 samm 3: RAHA-TAGASTUS + KREEDITARVE tagastusel ("Vastab"=true peal).
 *
 * POST { return_id, actor_email?, actor_role? }
 *   → loe tagastus (refund_amount, received_at, order_id, read) + Montonio makse-uuid
 *   → performRefund({ idempotencyKey = return_id, paymentUuid, amountCents, ... })  [refund-ledger SSoT]
 *   → issueCreditNote (kreeditarve + kiri kliendile) SAMAS voos  [credit-note-issue SSoT, HARD RULE #5]
 *
 * ⚠️ KREEDITARVE käivitub AINULT siit ("Vastab"=true), MITTE tagastuse saabumisel (Tarmo
 *   loogikaparandus 2026-12-20): keeldumisel ("Ei vasta") EI tohi kreeditarve olla juba väljas.
 *   Kreeditarve väljastatakse vastuvõetud teedel (edukas refund VÕI Montonio-puudu = käsitsi-hüvitis);
 *   zero_amount / not_received → EI kreeditarvet. issueCreditNote on idempotentne (return_id-põhine).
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
import { performRefund, recordManualRefundPending } from "../../../lib/refund-ledger.js"
import { issueCreditNote } from "../../../lib/credit-note-issue.js"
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
    canceled_at?: string | null
    status?: string | null
    display_id?: number | null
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
        "canceled_at",
        "status",
        "display_id",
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

  // 🛡 TÜHISTATUD-TAGASTUSE VÄRAV (2026-12-21, #49/#10 intsident): tühistatud tagastusele raha
  //   EI tagastata ega kreeditarvet EI väljastata. (Juur: tühistatud #10 näitas aktiivseid nuppe →
  //   "Vastab" klõbiti.) Keeldub ENNE raha-/kreeditarve-voogu. 409.
  if (ret.canceled_at != null || ret.status === "canceled") {
    res.status(409).json({
      ok: false,
      error: `Tagastus #${ret.display_id ?? "?"} on tühistatud — raha tagastamine pole võimalik.`,
    })
    return
  }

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

  // VÄRAV 3 — Montonio makse olemas. EI leitud → KÄSITSI-hüvitis, AGA tagastus on VASTU VÕETUD →
  // kreeditarve väljastatakse ikka (klient vajab kreeditarvet; raha tagastatakse käsitsi).
  if (!paymentUuid) {
    await notifyTelegram(
      `💸⚠️ Käsitsi-hüvitis vaja — tagastus ${returnId} (tellimus ${orderId}): Montonio makset ei leitud ` +
        `(nt pangaülekanne / pp_system_default). Summa €${(amountCents / 100).toFixed(2)}. Tagasta raha käsitsi.`
    ).catch(() => {})
    // KREEDITARVE ⟺ REFUND PAAR (Tarmo 2026-12-22, punkt 3): registreeri manuaal-ootel refund-rida
    //   ENNE kreeditarvet → iga kreeditarvega käib refund-rida (DB-trigger 020 nõuab seda). Admin
    //   tagastab raha käsitsi ja märgib confirmed; refund-reconcile raporteerib vananenud manuaal-ootel.
    await recordManualRefundPending({ idempotencyKey: returnId, orderId, amountCents, currency, reason: "manual_no_montonio" })
    const cn = await issueCreditNote(container as any, { orderId, returnId })
    res.json({
      ok: true,
      skipped: true,
      reason: "no_montonio_payment",
      amount_cents: amountCents,
      credit_note: { sent: cn.sent, ...(cn.credit_note_number ? { number: cn.credit_note_number } : {}), ...(cn.reason ? { reason: cn.reason } : {}) },
      message: "Montonio makset ei leitud — käsitsi-hüvitis vajalik (Telegram saadetud). Kreeditarve väljastatud.",
    })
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
    // 🔗 KREEDITARVE ⟺ REFUND PAAR (Tarmo 2026-12-22, punkt 3 — MUUTUS 2026-12-22):
    //   refund.status === 'failed' (Montonio KEELDUS) → kreeditarvet EI väljastata. Varem väljastati
    //   kreeditarve ka failed-refundil → vastuolu "kreeditarve on, raha mitte" (tõestatud #24/#49 —
    //   7/7 kreeditarvel puudus edukas refund). Nüüd: 'pending'/'confirmed' → kreeditarve (raha liigub);
    //   'failed' → kreeditarve HOITAKSE kinni, Telegram, admin parandab makse ja proovib uuesti
    //   (performRefund on idempotentne, failed → taasta pending). DB-trigger 020 on viimane kaitse.
    if (result.status === "failed") {
      await notifyTelegram(
        `💸❌ Refund KEELDUTUD (Montonio) — tagastus ${returnId} (tellimus ${orderId}), €${(amountCents / 100).toFixed(2)}: ` +
          `${result.error || "tundmatu"}. KREEDITARVET EI väljastatud (paari-reegel). Paranda makse ja proovi uuesti.`
      ).catch(() => {})
      res.status(502).json({
        ok: false,
        status: "failed",
        error:
          "Raha-tagastus ebaõnnestus (Montonio keeldus) — kreeditarvet ei väljastatud. Kontrolli makset ja proovi uuesti.",
        ...(result.error ? { montonio_error: result.error } : {}),
      })
      return
    }
    // Kreeditarve + kiri SAMAS voos (refund käivitatud: pending/confirmed). Idempotentne (return_id) →
    // kordus-"Vastab" ei saada kreeditarvet uuesti.
    const cn = await issueCreditNote(container as any, { orderId, returnId })
    res.json({
      ok: true,
      skipped: false,
      status: result.status,
      already_done: result.alreadyDone,
      duplicate: !!result.duplicate,
      amount_cents: amountCents,
      credit_note: { sent: cn.sent, ...(cn.credit_note_number ? { number: cn.credit_note_number } : {}), ...(cn.reason ? { reason: cn.reason } : {}) },
      ...(result.error ? { error: result.error } : {}),
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : "refund failed"
    await notifyTelegram(`💸❌ Refund KUKKUS — tagastus ${returnId} (tellimus ${orderId}): ${msg}`).catch(() => {})
    res.status(502).json({ ok: false, error: msg })
  }
}
