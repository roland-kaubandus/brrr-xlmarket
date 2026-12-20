/**
 * /admin/xl-return-reject — B.6 samm 3: TAGASTUSE KEELDUMINE ("Ei vasta"=matches:false peal).
 *
 * POST { return_id, order_id?, note? }
 *   → loe originaaltellimus (ostja e-post + keel + tagastuse display_id)
 *   → sendReturnRejection (kiri kliendile: raha EI tagastata, kreeditarvet EI väljastata)
 *   → KREEDITARVET EGA REFUND'i EI tehta (Tarmo loogikaparandus 2026-12-20).
 *
 * TURVAVÄRAV: kui sellele tagastusele on JUBA kreeditarve väljastatud (credit_note_number rida),
 *   siis tagastus on juba AKTSEPTEERITUD → keeldumist EI saa teha (ei saada keeldumiskirja). Vastus
 *   ok:false, reason:"already_credited" → admin näeb, et otsus on juba vastupidine.
 *
 * Auth: teenuskonto (actor_id). Roll (admin|müük) + logAction storefront-proxy's.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { sendReturnRejection, type OrderData } from "../../../lib/email.js"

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

  const body = (req.body || {}) as { return_id?: string; order_id?: string; note?: string | null }
  const returnId = String(body.return_id ?? "").trim()
  if (!returnId) {
    res.status(400).json({ ok: false, error: "return_id required" })
    return
  }
  const note = body.note != null ? String(body.note).slice(0, 2000) : null
  const container = req.scope

  // (1) Loe tagastus (order_id + display_id) + originaaltellimus (ostja e-post + keel).
  let orderId = String(body.order_id ?? "").trim()
  let returnDisplayId: number | string | undefined
  let order: OrderData | null = null
  try {
    const query = container.resolve("query") as any
    const { data: [ret] } = await query.graph({
      entity: "return",
      fields: ["id", "display_id", "order_id"],
      filters: { id: returnId },
    })
    if (!ret) {
      res.status(404).json({ ok: false, error: "Tagastust ei leitud" })
      return
    }
    returnDisplayId = ret.display_id ?? undefined
    if (!orderId) orderId = ret.order_id || ""

    const { data: [o] } = await query.graph({
      entity: "order",
      fields: [
        "id",
        "display_id",
        "email",
        "currency_code",
        "metadata",
        "shipping_address.*",
        "billing_address.*",
      ],
      filters: { id: orderId },
    })
    order = (o as unknown as OrderData) || null
    if (!order) {
      res.status(404).json({ ok: false, error: "Tellimust ei leitud" })
      return
    }
  } catch (e) {
    res.status(502).json({ ok: false, error: e instanceof Error ? e.message : "read failed" })
    return
  }

  // TURVAVÄRAV — kreeditarve juba väljastatud? → tagastus on aktsepteeritud, keeldumist EI saa teha.
  try {
    const c = makeClient()
    await c.connect()
    try {
      const { rows } = await c.query<{ number: string }>(
        "SELECT number FROM credit_note_number WHERE return_id = $1",
        [returnId]
      )
      if (rows[0]) {
        res.json({
          ok: false,
          reason: "already_credited",
          credit_note_number: rows[0].number,
          message: "Sellele tagastusele on juba kreeditarve väljastatud (aktsepteeritud) — keeldumist ei saa teha.",
        })
        return
      }
    } finally {
      await c.end()
    }
  } catch {
    // Kui kontroll kukub (nt tabel puudub seeria-väljas), jätka — keeldumiskiri on madala riskiga.
  }

  // (2) Saada keeldumiskiri kliendile. EI kreeditarvet, EI refund'i.
  try {
    const result = await sendReturnRejection(order, { returnDisplayId, note })
    res.json({ ok: true, rejected: true, email_sent: !!result?.sent, return_id: returnId })
  } catch (e) {
    res.status(502).json({ ok: false, error: e instanceof Error ? e.message : "rejection email failed" })
  }
}
