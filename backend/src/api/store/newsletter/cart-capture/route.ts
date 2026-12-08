import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { upsertAbandonedCart } from "../../../../modules/newsletter/db"
import { isValidEmail } from "../../../../modules/newsletter/logic"

// Kogumise-lipp (vaikimisi OFF, sama SSoT mis consent/subscribe). Enne poliitika heakskiitu no-op.
function collectionEnabled(): boolean {
  return process.env.NEWSLETTER_COLLECTION_ENABLED === "true"
}

// POST /store/newsletter/cart-capture — pooleli jäetud korvi püüdmine (Pakett 2 osa B).
// Body: { cart_id, email, locale? }. Loob/uuendab active korvi-rea → job saadab meeldetuletuse 1h + 24h.
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  if (!collectionEnabled()) {
    res.status(403).json({ error: "newsletter collection disabled" })
    return
  }

  const body = (req.body ?? {}) as Record<string, unknown>
  const email = body.email
  const cartId = typeof body.cart_id === "string" ? body.cart_id : ""
  if (!isValidEmail(email)) {
    res.status(400).json({ error: "valid email required" })
    return
  }
  if (!cartId.trim()) {
    res.status(400).json({ error: "cart_id required" })
    return
  }
  const locale = typeof body.locale === "string" ? body.locale : "et"

  try {
    const row = await upsertAbandonedCart({ cartId, email, locale })
    // row null = korv juba completed/stopped (ei taasaktiveerita) — kliendile ikka 200 (no-op).
    res.status(200).json({ ok: true, captured: !!row })
  } catch (e) {
    console.error("[newsletter] cart-capture kirjutamine ebaõnnestus:", e)
    res.status(500).json({ error: "cart capture failed" })
  }
}
