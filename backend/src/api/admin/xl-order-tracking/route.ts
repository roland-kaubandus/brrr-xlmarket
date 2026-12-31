/**
 * /admin/xl-order-tracking — Moodul 2 "Jälgimiskoodid / pakid" (Tarmo 2026-12-26).
 *
 * GET  ?order_id=...            → loe tellimuse paki-read (järjekorras package_no).
 * POST { order_id, tracking_code, carrier?, tracking_url?, package_no? }
 *        → INSERT paki-rida + saada KOHE kliendile paki-kiri (sendPackageTracking) + email_sent_at.
 *        → tagastab auto_dispatch=true, kui tellimus = 1 toode × kogus 1 JA see on ESIMENE kood
 *          (ei saa olla mitu pakki → esimene kood = väljastatud; klient kutsub dispatch'i).
 * DELETE { id }                 → eemalda ekslik rida.
 *
 * "Kiri IGA paki kohta" (Tarmo): iga lisatud kood = kohe eraldi kiri. "Märgi väljastatuks"
 * (OrderDetailClient nupp → /api/admin/orders/dispatch) EI saada topeltkirja —
 * order-shipped.ts hoiab generic-kirja tagasi, kui paki-kirjad juba saadetud (email_sent_at).
 *
 * Tarnija-agnostiline, fail-loud. Auth: teenuskonto (actor_id); roll + logAction = storefront-proxy.
 * HARD #5 — e-posti saatmine elab BACKENDis (email.ts on backend-only), mitte proxys.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { sendPackageTracking, type OrderData } from "../../../lib/email.js"
import { shopCurrency } from "../../../lib/site-profile.js"
import { notifyTelegram } from "../../../lib/telegram.js"
import { getOrderLineSummary, isSingleLineQty1, isMultiItem } from "../../../lib/order-status.js"
import { listCouriers, findCourier, trackingUrlFor, isCourierConfirmed, fallbackTrackingUrl } from "../../../lib/couriers.js"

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

function authed(req: MedusaRequest): boolean {
  return Boolean((req as any).auth_context?.actor_id)
}

export async function GET(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!authed(req)) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const orderId = String((req.query?.order_id as string) ?? "").trim()
  if (!orderId) {
    res.status(400).json({ ok: false, error: "order_id required" })
    return
  }
  const client = makeClient()
  try {
    await client.connect()
    const { rows } = await client.query(
      `SELECT id, order_id, package_no, tracking_code, carrier, tracking_url, email_sent_at, note, created_at, created_by
         FROM xl_order_tracking WHERE order_id = $1 ORDER BY package_no ASC, created_at ASC`,
      [orderId]
    )
    // Kullerite nimekiri dropdown'i jaoks (SSoT config/couriers.yaml) — sama kutse, mitte eraldi.
    res.json({ ok: true, rows, couriers: listCouriers() })
  } catch (e: any) {
    // Tabel puudu (migratsioon rakendamata) → fail-safe tühi, EI 500 (admin-leht ei kuku).
    if (e?.code === "42P01") {
      res.json({ ok: true, rows: [], couriers: listCouriers(), degraded: "table_missing" })
      return
    }
    res.status(502).json({ ok: false, error: e instanceof Error ? e.message : "read failed" })
  } finally {
    await client.end().catch(() => {})
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!authed(req)) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const body = (req.body || {}) as {
    order_id?: string
    tracking_code?: string
    carrier?: string
    tracking_url?: string
    package_no?: number
    actor_detail?: string
  }
  const orderId = String(body.order_id ?? "").trim()
  const trackingCode = String(body.tracking_code ?? "").trim()
  if (!orderId || !trackingCode) {
    res.status(400).json({ ok: false, error: "order_id + tracking_code required" })
    return
  }
  // Kuller = dropdown-slug (config/couriers.yaml). Säilita KUVATAV nimi (vana vaba-tekst jääb nii).
  const carrierInput = body.carrier ? String(body.carrier).slice(0, 120).trim() : null
  const courier = carrierInput ? findCourier(carrierInput) : null
  const carrier = courier ? courier.name : carrierInput
  const manualUrl = body.tracking_url ? String(body.tracking_url).slice(0, 2000).trim() : null
  // "muu" (malli-ta kuller) ilma käsitsi-lingita → link KOHUSTUSLIK (Tarmo 2026-12-27).
  if (!manualUrl && courier && !courier.url_template) {
    res.status(400).json({
      ok: false,
      error: "Selle kulleri ('muu') puhul on jälgimis-link kohustuslik — sisesta link käsitsi.",
    })
    return
  }
  // Jälgimislink (Tarmo 2026-12-27): käsitsi-link VÕIDAB (usaldatav override); muidu AINULT
  // KINNITATUD kuller-mall → primaarne link. Kinnitamata ("kahtlane") mall EI lähe kliendi-nupuks —
  // kiri kasutab universaalset varulinki (17TRACK). courierUrl eraldi = esimese-paki kontrolliks.
  const confirmed = courier ? isCourierConfirmed(courier.slug) : false
  const courierUrl = courier ? trackingUrlFor(courier.slug, trackingCode) : null
  const fallbackUrl = fallbackTrackingUrl(trackingCode)
  const trackingUrl = manualUrl || (confirmed ? courierUrl : null)
  const actorDetail = body.actor_detail ? String(body.actor_detail).slice(0, 320) : null

  const client = makeClient()
  try {
    await client.connect()

    // (1) Praegused read → package_no + "esimene kood?" (erand 1 jaoks).
    const existing = await client.query(
      `SELECT COUNT(*)::int AS n, COALESCE(MAX(package_no), 0)::int AS maxpkg FROM xl_order_tracking WHERE order_id = $1`,
      [orderId]
    )
    const existingCount = existing.rows[0]?.n ?? 0

    // "Esimene pakk selle kulleriga?" — kui kuller-mall on KINNITAMATA, saadame hiljem Telegrami
    // "kontrolli linki" (Tarmo 2026-12-27: mall kinnitatakse esimeste päris VEVOR-pakkide peal).
    let firstForCourier = false
    if (courier && courier.url_template && !confirmed && !manualUrl && carrier) {
      try {
        const cc = await client.query(
          `SELECT COUNT(*)::int AS n FROM xl_order_tracking WHERE carrier = $1`,
          [carrier]
        )
        firstForCourier = (cc.rows[0]?.n ?? 0) === 0
      } catch {
        /* ebakindel → ära blokeeri; ei saada ka Telegrami */
      }
    }
    const packageNo = Number.isFinite(body.package_no) && Number(body.package_no) > 0
      ? Number(body.package_no)
      : (existing.rows[0]?.maxpkg ?? 0) + 1

    // Rea-kokkuvõte SSoT-helperist (order-status.ts — dekoreeritud väljade toore-SQL SSoT).
    // Erand 1: 1 rida × kogus 1 → auto-väljastus. Mitu toodet → paki-kirja "eraldi pakis" lause.
    let singleLineQty1 = false
    let multiItem = false
    try {
      const summary = await getOrderLineSummary(client, orderId)
      singleLineQty1 = isSingleLineQty1(summary)
      multiItem = isMultiItem(summary)
    } catch {
      /* ebakindel → ohutu vaikimisi: ära auto-väljasta; kiri ilma "eraldi pakis" lauseta */
    }

    // (2) INSERT rida (idempotentne UNIQUE(order_id, tracking_code) → duplikaat = 409).
    const id = `xot_${orderId.slice(-16)}_${Date.now().toString(36)}`
    try {
      await client.query(
        `INSERT INTO xl_order_tracking (id, order_id, package_no, tracking_code, carrier, tracking_url, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, orderId, packageNo, trackingCode, carrier, trackingUrl, actorDetail]
      )
    } catch (e: any) {
      if (e?.code === "23505") {
        res.status(409).json({ ok: false, error: "See jälgimiskood on juba lisatud" })
        return
      }
      throw e
    }

    // (3) Loe tellimuse andmed Medusa-query'st + saada paki-kiri. Fail-loud, AGA kiri ei murra
    //     rida (rida on juba sees) — kirja-viga → Telegram + email_sent_at jääb NULL (retry hiljem).
    let emailSent = false
    try {
      const query = (req.scope.resolve("query") as any)
      const { data } = await query.graph({
        entity: "order",
        fields: [
          "id",
          "display_id",
          "email",
          "currency_code",
          "metadata",
          "shipping_address.first_name",
        ],
        filters: { id: orderId },
      })
      const o = data?.[0]
      if (o) {
        const orderData: OrderData = {
          id: o.id,
          display_id: o.display_id,
          email: o.email,
          total: 0, // paki-kiri ei kuva summat (sendPackageTracking ei kasuta total'it)
          currency_code: o.currency_code || shopCurrency(),
          items: [],
          metadata: o.metadata || undefined,
          shipping_address: o.shipping_address || undefined,
        }
        try {
          await sendPackageTracking(orderData, {
            packageNo,
            trackingCode,
            trackingUrl: trackingUrl || undefined,
            fallbackUrl: fallbackUrl || undefined,
            carrier: carrier || undefined,
            multiItem,
          })
          emailSent = true
          await client.query(`UPDATE xl_order_tracking SET email_sent_at = now() WHERE id = $1`, [id])
        } catch (mailErr) {
          await notifyTelegram(
            `⚠️ Paki-kiri EI läinud — tellimus ${o.display_id ?? orderId}, kood ${trackingCode}: ${
              mailErr instanceof Error ? mailErr.message : String(mailErr)
            }`
          ).catch(() => {})
        }
      }
    } catch (qErr) {
      await notifyTelegram(
        `⚠️ Paki-kiri: tellimuse lugemine kukkus (${orderId}): ${
          qErr instanceof Error ? qErr.message : String(qErr)
        }`
      ).catch(() => {})
    }

    // Erand 1: 1 toode × kogus 1 JA esimene kood → auto-väljastus (klient kutsub dispatch'i).
    const autoDispatch = singleLineQty1 && existingCount === 0

    // Esimene pakk KINNITAMATA kulleri-malliga → Telegram "kontrolli linki" (HARD RULE #6 nähtavus).
    // Klient sai universaalse varulingi (17TRACK) — ohutu vaikimisi. Kui kuller-mall töötab päris
    // paki peal, sea config/couriers.yaml → confirmed: true (siis hakkab kiri kuller-malli kasutama).
    if (firstForCourier && courierUrl) {
      await notifyTelegram(
        `🔎 KONTROLLI JÄLGIMISLINKI — esimene pakk kulleriga "${carrier}" (kinnitamata mall).\n` +
          `Kood: ${trackingCode}\nKuller-link (test): ${courierUrl}\n` +
          `Klient sai varulingi (17TRACK). Kui kuller-link töötab → config/couriers.yaml "${courier?.slug}" confirmed: true.`
      ).catch(() => {})
    }

    res.json({
      ok: true,
      row: { id, order_id: orderId, package_no: packageNo, tracking_code: trackingCode, carrier, tracking_url: trackingUrl, email_sent_at: emailSent ? new Date().toISOString() : null },
      email_sent: emailSent,
      auto_dispatch: autoDispatch,
    })
  } catch (e) {
    res.status(502).json({ ok: false, error: e instanceof Error ? e.message : "insert failed" })
  } finally {
    await client.end().catch(() => {})
  }
}

export async function DELETE(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!authed(req)) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const id = String(((req.body || {}) as any).id ?? (req.query?.id as string) ?? "").trim()
  if (!id) {
    res.status(400).json({ ok: false, error: "id required" })
    return
  }
  const client = makeClient()
  try {
    await client.connect()
    const r = await client.query(`DELETE FROM xl_order_tracking WHERE id = $1`, [id])
    res.json({ ok: true, deleted: r.rowCount ?? 0 })
  } catch (e) {
    res.status(502).json({ ok: false, error: e instanceof Error ? e.message : "delete failed" })
  } finally {
    await client.end().catch(() => {})
  }
}
