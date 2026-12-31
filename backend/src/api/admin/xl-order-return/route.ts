/**
 * /admin/xl-order-return — B.6 samm 3: LOO TAGASTUS (requested, EI veel saabunud).
 *
 * POST { order_id, items: [{ id (order line item id), quantity, reason_id?, note? }], note?, created_by? }
 *   → beginReturnOrderWorkflow → requestItemReturnWorkflow → confirmReturnRequestWorkflow
 *   → tagastus staatuses REQUESTED (received_at = NULL). Emiteerib AINULT `order.return_requested`.
 *
 * ⚠️ TEADLIK VALIK: EI kasuta `createAndCompleteReturnOrderWorkflow` — see emiteerib
 *   `order.return_received` KOHE (ka receive_now=false korral) → kreeditarve-subscriber
 *   (received_quantity=0 → fallback requested-kogusele) väljastaks kreeditarve ENNE kauba saabumist.
 *   Granulaarne begin→request→confirm emiteerib ainult REQUESTED. Kolm sammu:
 *   Loo → Saabus (ainult received_at) → Vastab (kreeditarve + raha SAMAS voos, Tarmo 2026-12-20).
 *   Receive EI väljasta enam kreeditarvet — alles "Vastab"=true kinnitab selle (keeldumisel kreeditarvet ei).
 *
 * Auth: teenuskonto (actor_id). Kirjutamine logitakse storefront-proxy's (logAction, B.5).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import {
  beginReturnOrderWorkflow,
  requestItemReturnWorkflow,
  confirmReturnRequestWorkflow,
  deleteOrderChangeWorkflow,
  cancelReturnWorkflow,
} from "@medusajs/core-flows"
import { isReturnReasonCode } from "../../../lib/return-taxonomy.js"
import { sendReturnConfirmation } from "../../../lib/email.js"
import { shopCurrency } from "../../../lib/site-profile.js"
import { notifyTelegram } from "../../../lib/telegram.js"
import {
  makeReturnGuardClient,
  checkReturnableQuantities,
  estonianMedusaError,
} from "../../../lib/return-guards.js"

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

/**
 * Salvesta tagastuse PÕHJUS (part 2, Tarmo 2026-12-20): statistika + seadus
 * (14p-taganemine ≠ defekt). Best-effort: tagastus on JUBA loodud (confirm õnnestus),
 * seega põhjuse-write'i kukkumine EI tohi tagastust tühistada — logi + jätka.
 */
async function saveReturnReason(
  returnId: string,
  orderId: string,
  reasonCode: string,
  reasonDetail: string | null,
  createdBy: string | null,
  extra?: {
    consentWithdrawal?: boolean | null
    channel?: string | null
    customerNote?: string | null
    customerEmail?: string | null
  }
): Promise<void> {
  const consent = extra?.consentWithdrawal ?? null
  const channel = extra?.channel ?? null
  const customerNote = extra?.customerNote ?? null
  const customerEmail = extra?.customerEmail ?? null
  const c = makeClient()
  await c.connect()
  try {
    await c.query(
      `INSERT INTO xl_return_reason
         (return_id, order_id, reason_code, reason_detail, created_by,
          consent_withdrawal, consent_at, channel, customer_note, customer_email,
          created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,
               $6::boolean, CASE WHEN $6::boolean IS NULL THEN NULL ELSE now() END, $7, $8, $9,
               now(), now())
       ON CONFLICT (return_id) DO UPDATE SET
         order_id           = EXCLUDED.order_id,
         reason_code        = EXCLUDED.reason_code,
         reason_detail      = EXCLUDED.reason_detail,
         created_by         = COALESCE(EXCLUDED.created_by, xl_return_reason.created_by),
         consent_withdrawal = COALESCE(EXCLUDED.consent_withdrawal, xl_return_reason.consent_withdrawal),
         consent_at         = COALESCE(EXCLUDED.consent_at, xl_return_reason.consent_at),
         channel            = COALESCE(EXCLUDED.channel, xl_return_reason.channel),
         customer_note      = COALESCE(EXCLUDED.customer_note, xl_return_reason.customer_note),
         customer_email     = COALESCE(EXCLUDED.customer_email, xl_return_reason.customer_email),
         updated_at         = now()`,
      [returnId, orderId, reasonCode, reasonDetail, createdBy, consent, channel, customerNote, customerEmail]
    )
  } finally {
    await c.end().catch(() => {})
  }
}

/**
 * Salvesta kliendi tagastus-fotode VIITED (object_key privaatses Scaleway bucketis).
 * Baidid EI lähe DB-sse. Best-effort nagu reason-save — tagastus on juba loodud.
 */
async function saveReturnPhotos(
  returnId: string,
  orderId: string,
  photos: Array<{ key: string; bucket: string; content_type?: string | null; bytes?: number | null }>
): Promise<void> {
  if (!photos.length) return
  const c = makeClient()
  await c.connect()
  try {
    for (const p of photos) {
      await c.query(
        `INSERT INTO xl_return_photo (return_id, order_id, object_key, bucket, content_type, bytes, created_at)
         VALUES ($1,$2,$3,$4,$5,$6, now())`,
        [returnId, orderId, p.key, p.bucket, p.content_type ?? null, Number.isFinite(p.bytes as number) ? p.bytes : null]
      )
    }
  } finally {
    await c.end().catch(() => {})
  }
}

/**
 * Medusa v2 vead EI OLE `instanceof Error` — nad on tavalised objektid
 * ({ message, name:"Error", __isMedusaError:true, type:"invalid_data", ... }),
 * constructor.name === "Object". Seega `e instanceof Error ? e.message : ...`
 * NEELAB päris-sõnumi. See ekstraktor loeb `e.message` igalt kujult.
 * (Tõestatud 2026-12-20: #49 502 "create return failed" peitis päris-vea
 *  "Cannot request to return more items than what was fulfilled for item ...".)
 */
function medusaErrMsg(e: unknown, fallback: string): string {
  if (e && typeof e === "object") {
    const m = (e as any).message
    if (typeof m === "string" && m.trim()) return m
  }
  if (typeof e === "string" && e.trim()) return e
  return fallback
}

interface ReturnItemInput {
  id?: string // order line item id (orli_...)
  quantity?: number
  reason_id?: string | null
  note?: string | null
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }

  const body = (req.body || {}) as {
    order_id?: string
    items?: ReturnItemInput[]
    note?: string | null
    created_by?: string | null
    reason_code?: string | null
    reason_detail?: string | null
    // Part 2 (kliendi tagastusvorm) — valikulised väljad:
    photos?: Array<{ key?: string; bucket?: string; content_type?: string | null; bytes?: number | null }>
    consent_withdrawal?: boolean | null
    channel?: string | null
    customer_note?: string | null
    customer_email?: string | null
  }
  const orderId = String(body.order_id ?? "").trim()
  if (!orderId) {
    res.status(400).json({ ok: false, error: "order_id required" })
    return
  }

  // Part 2: tagastuse PÕHJUS on KOHUSTUSLIK (valik, mitte vaba tekst). Valideeri SSoT vastu.
  const reasonCode = String(body.reason_code ?? "").trim()
  if (!reasonCode) {
    res.status(400).json({ ok: false, error: "Tagastuse põhjus on kohustuslik" })
    return
  }
  if (!isReturnReasonCode(reasonCode)) {
    res.status(400).json({ ok: false, error: `Tundmatu tagastuse põhjus: ${reasonCode}` })
    return
  }
  const reasonDetail = body.reason_detail != null ? String(body.reason_detail).slice(0, 2000) : null
  // "muu" nõuab selgitust
  if (reasonCode === "muu" && !(reasonDetail && reasonDetail.trim())) {
    res.status(400).json({ ok: false, error: "Põhjus 'muu' nõuab selgitust" })
    return
  }

  const items = (body.items || [])
    .map((i) => {
      const id = String(i?.id ?? "").trim()
      const quantity = Number(i?.quantity)
      if (!id || !(quantity > 0)) return null
      return {
        id,
        quantity,
        ...(i.reason_id ? { reason_id: String(i.reason_id) } : {}),
        ...(i.note ? { note: String(i.note).slice(0, 2000) } : {}),
      }
    })
    .filter(Boolean) as Array<{ id: string; quantity: number; reason_id?: string; note?: string }>

  if (!items.length) {
    res.status(400).json({ ok: false, error: "items required (id + quantity > 0)" })
    return
  }

  const createdBy = body.created_by ? String(body.created_by).slice(0, 320) : undefined

  // Part 2 (kliendi tagastusvorm) — valikulised väljad. Puuduvad vanal admin-voolul → null/[].
  // channel: 'admin' (XL Admin) vs 'klient' (kliendi vorm) — jälgitavuseks.
  const channel = body.channel != null ? String(body.channel).slice(0, 40) : null
  const customerNote = body.customer_note != null ? String(body.customer_note).slice(0, 2000) : null
  const customerEmail = body.customer_email != null ? String(body.customer_email).slice(0, 320) : null
  const consentWithdrawal =
    typeof body.consent_withdrawal === "boolean" ? body.consent_withdrawal : null
  // Foto-VIITED (object_key privaatses Scaleway bucketis). Baidid EI tule DB-sse.
  const photos = (Array.isArray(body.photos) ? body.photos : [])
    .map((p) => {
      const key = String(p?.key ?? "").trim()
      const bucket = String(p?.bucket ?? "").trim()
      if (!key || !bucket) return null
      return {
        key: key.slice(0, 512),
        bucket: bucket.slice(0, 128),
        content_type: p?.content_type ? String(p.content_type).slice(0, 128) : null,
        bytes: Number.isFinite(Number(p?.bytes)) ? Number(p?.bytes) : null,
      }
    })
    .filter(Boolean) as Array<{ key: string; bucket: string; content_type: string | null; bytes: number | null }>

  const container = req.scope

  // 🛡 PRE-FLIGHT VÄRAV (2026-12-21, #49/#24 intsident) — TOPELT-TAGASTUSE/TOPELT-KREEDITARVE kaitse.
  //   Kumulatiivne: available = fulfilled − return_requested − return_received, iga rea kohta.
  //   Medusa natiiv-guard kontrollib AINULT pending requested ≤ fulfilled (MITTE kumulatiivset) →
  //   vastuvõetud tagastuse järel (requested→0) saaks uuesti nõuda → topelt-kreeditarve.
  //   Kontroll on read-only (ei lukusta, ei ava Medusa-transaktsiooni) → EI tekita orb order_change'i.
  //   Rikkumisel: 409 + EESTIKEELNE viga, mis nimetab olemasoleva aktiivse tagastuse (#N).
  {
    const gc = makeReturnGuardClient()
    try {
      await gc.connect()
      const check = await checkReturnableQuantities(
        gc,
        orderId,
        items.map((i) => ({ id: i.id, quantity: i.quantity }))
      )
      if (!check.ok) {
        res.status(409).json({ ok: false, error: check.error })
        return
      }
    } catch (ge) {
      // SILENT-OK: pre-flight värav ise ei tohi tagastust blokeerida DB-vea tõttu → logi + jätka
      // (Medusa natiiv-guard jõustab returnable-koguse ikka taga → EI ole andmekadu/üle-tagastus,
      // kaob ainult kenam eesti 409-sõnum). Fail-open AINULT värava enda vea, mitte rikkumise korral.
      console.error(`[xl-order-return] pre-flight guard DB error order=${orderId}: ${medusaErrMsg(ge, "guard failed")}`)
    } finally {
      await gc.end().catch(() => {})
    }
  }

  // B2: jälgi begin-i tulemit, et kukkumisel [2]/[3] rollback'ida orb.
  // (begin loob pending order_change, mis BLOKEERIB kogu order'i — kui request/confirm
  //  kukub, jääb "open" return + "pending" order_change → järgmine "Loo tagastus" annab
  //  "Order already has an existing active order change". Tõestatud #49, 2026-12-20.)
  let begunReturnId: string | undefined
  let begunOrderChangeId: string | undefined

  try {
    // 1) ALUSTA tagastust (loob return + order_change return_request). Tulem = OrderChange (id + return_id).
    const beginRes = await beginReturnOrderWorkflow(container).run({
      input: { order_id: orderId, created_by: createdBy, description: body.note || undefined },
    })
    const orderChange = beginRes.result as { id?: string; return_id?: string } | undefined
    begunReturnId = orderChange?.return_id
    begunOrderChangeId = orderChange?.id
    if (!begunReturnId) {
      res.status(502).json({ ok: false, error: "begin-return ei tagastanud return_id" })
      return
    }

    // 2) LISA tagastatavad read (order line item id + kogus).
    await requestItemReturnWorkflow(container).run({
      input: { return_id: begunReturnId, items },
    })

    // 3) KINNITA tagastuse-päring → staatus REQUESTED (received_at NULL). Emiteerib order.return_requested.
    await confirmReturnRequestWorkflow(container).run({
      input: { return_id: begunReturnId, confirmed_by: createdBy },
    })

    // 4) Salvesta PÕHJUS + part 2 väljad (best-effort — tagastus on juba loodud, viga ei tühista).
    try {
      await saveReturnReason(begunReturnId, orderId, reasonCode, reasonDetail, createdBy ?? null, {
        consentWithdrawal,
        channel,
        customerNote,
        customerEmail,
      })
    } catch (pe) {
      // FAIL-LOUD: tagastus loodud + klient näeb "esitatud", AGA põhjus + NÕUSOLEKU-tagasivõtt
      // (GDPR) + klient-märkus kadusid vaikselt → nähtav Telegram, et admin saaks käsitsi lisada.
      const pm = medusaErrMsg(pe, "reason save failed")
      console.error(`[xl-order-return] reason save FAIL return=${begunReturnId} code=${reasonCode}: ${pm}`)
      await notifyTelegram(
        `🧾❌ Tagastuse PÕHJUS/nõusolek EI salvestunud (return=${begunReturnId}, order=${orderId}, code=${reasonCode}): ${pm}`
      ).catch(() => {})
    }

    // 4b) Salvesta foto-VIITED (best-effort). Baidid on juba privaatses bucketis (storefront upload).
    if (photos.length) {
      try {
        await saveReturnPhotos(begunReturnId, orderId, photos)
      } catch (phe) {
        // FAIL-LOUD: baidid on privaatses bucketis, AGA DB-viited kadusid → XL Admin näeks
        // "fotosid pole", kuigi klient laadis üles → nähtav Telegram.
        const phm = medusaErrMsg(phe, "photo save failed")
        console.error(`[xl-order-return] photo save FAIL return=${begunReturnId} n=${photos.length}: ${phm}`)
        await notifyTelegram(
          `📷❌ Tagastuse FOTO-viited EI salvestunud (return=${begunReturnId}, order=${orderId}, n=${photos.length}): ${phm}`
        ).catch(() => {})
      }
    }

    // 5) Tagastuse VASTUVÕTU KINNITUSKIRI kliendile (part 5, Tarmo 2026-12-20).
    //    Best-effort — tagastus on juba loodud, kirja-viga EI tühista tagastust (nagu reason-save).
    //    emailGate (sendEmail sees) jõustab staging-allowlist'i. Fail-loud: logi veateade.
    try {
      const query = container.resolve("query") as any
      const [{ data: orders }, { data: rets }] = await Promise.all([
        query.graph({
          entity: "order",
          fields: [
            "id",
            "display_id",
            "email",
            "currency_code",
            "metadata",
            "shipping_address.first_name",
            "shipping_address.country_code",
            "billing_address.first_name",
            "billing_address.country_code",
          ],
          filters: { id: orderId },
        }),
        query.graph({ entity: "return", fields: ["display_id"], filters: { id: begunReturnId } }),
      ])
      const o = orders?.[0]
      if (o?.email) {
        await sendReturnConfirmation(
          {
            id: o.id,
            display_id: o.display_id,
            email: o.email,
            total: 0,
            currency_code: o.currency_code || shopCurrency(),
            items: [],
            metadata: o.metadata || undefined,
            shipping_address: o.shipping_address || undefined,
            billing_address: o.billing_address || undefined,
          },
          {
            returnDisplayId: rets?.[0]?.display_id,
            reasonCode,
            reasonDetail,
          }
        )
      } else {
        console.warn(`[xl-order-return] kinnituskiri vahele — order ${orderId} ilma e-postita`)
      }
    } catch (me) {
      // FAIL-LOUD: tagastus loodud, AGA klient ei saanud vastuvõtu-kinnituskirja → nähtav Telegram
      // (sama muster kui order-placed.ts kirja-vead).
      const mm = medusaErrMsg(me, "confirmation email failed")
      console.error(`[xl-order-return] kinnituskiri FAIL return=${begunReturnId} order=${orderId}: ${mm}`)
      await notifyTelegram(
        `📧❌ Tagastuse KINNITUSKIRI KUKKUS (return=${begunReturnId}, order=${orderId}): ${mm}`
      ).catch(() => {})
    }

    res.json({
      ok: true,
      return_id: begunReturnId,
      order_id: orderId,
      items: items.length,
      reason_code: reasonCode,
    })
  } catch (e) {
    // Tõlgi tuntud toored Medusa-sõnumid eesti keelde (viimane kaitse, kui pre-flight vahele jäi).
    const msg = estonianMedusaError(medusaErrMsg(e, "create return failed"))
    // B2 ROLLBACK: begin õnnestus, aga [2]/[3] kukkus → korista orb,
    // et pending order_change ei blokeeriks kogu order'it. Best-effort, ei neela päris-viga.
    if (begunOrderChangeId || begunReturnId) {
      try {
        if (begunOrderChangeId) {
          await deleteOrderChangeWorkflow(container).run({ input: { ids: [begunOrderChangeId] } })
        }
        if (begunReturnId) {
          await cancelReturnWorkflow(container).run({
            input: { return_id: begunReturnId, no_notification: true },
          })
        }
        console.log(`[xl-order-return] ROLLBACK OK order=${orderId} return=${begunReturnId} oc=${begunOrderChangeId}`)
      } catch (re) {
        // FAIL-LOUD: rollback kukkus → orb pending order_change võib blokeerida kogu order'it
        // (vrd rogue-index intsident) → nähtav Telegram, et admin saaks käsitsi koristada.
        const rm = medusaErrMsg(re, "rollback failed")
        console.error(
          `[xl-order-return] ROLLBACK FAIL order=${orderId} return=${begunReturnId} oc=${begunOrderChangeId}: ${rm}`
        )
        await notifyTelegram(
          `⚠️❌ Tagastuse ROLLBACK KUKKUS (order=${orderId}, return=${begunReturnId}, oc=${begunOrderChangeId}) — orb order_change võib order'it blokeerida, koristada käsitsi: ${rm}`
        ).catch(() => {})
      }
    }
    res.status(502).json({ ok: false, error: msg })
  }
}
