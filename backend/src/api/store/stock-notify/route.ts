import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { recordStockNotify } from "../../../modules/stock-notify/db"
import { isValidEmail, normalizeIp, isHoneypotFilled, SlidingWindowRateLimiter } from "../../../modules/newsletter/logic"

// POST /store/stock-notify — "Teata, kui saabub". Ajutiselt otsas toote lehel klient jätab e-posti →
// kui toode tuleb LAOSSE tagasi (Meili in_stock=true), job saadab ÜHE teate (anti-spämm notified_at).
//
// KAITSED (HARD RULE #6 — turvaline vaikeväärtus, sama muster mis newsletter/subscribe):
//   1) Kogumis-lipp vaikimisi OFF (STOCK_NOTIFY_ENABLED) → 403.
//   2) Honeypot täidetud → bot → VAIKNE 200 no-op (ei viga, ei DB-kirjet).
//   3) Rate-limit per-IP → 429.
//   4) Vastus EI leki, kas rida juba olemas: alati geneeriline 200.

function collectionEnabled(): boolean {
  return process.env.STOCK_NOTIFY_ENABLED === "true"
}

const limiter = new SlidingWindowRateLimiter(5, 10 * 60 * 1000)

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  if (!collectionEnabled()) {
    res.status(403).json({ ok: false, error: "stock-notify disabled" })
    return
  }

  const body = (req.body ?? {}) as Record<string, unknown>

  // 2) Honeypot — bot → teeskle edu, ÄRA tee midagi (HARD RULE #6).
  if (isHoneypotFilled(body.website)) {
    console.log("[stock-notify] honeypot vallandus → vaikne no-op (bot)")
    res.status(200).json({ ok: true })
    return
  }

  const email = body.email
  if (!isValidEmail(email)) {
    res.status(400).json({ ok: false, error: "valid email required" })
    return
  }
  const productId = typeof body.product_id === "string" ? body.product_id : ""
  if (!productId) {
    res.status(400).json({ ok: false, error: "product_id required" })
    return
  }
  const handle = typeof body.handle === "string" ? body.handle : null
  const locale = typeof body.locale === "string" ? body.locale : "et"

  const xff = (req.headers["x-forwarded-for"] as string | undefined) ?? null
  const directIp = req.ip ?? (req.socket && req.socket.remoteAddress) ?? null
  const ua = (req.headers["user-agent"] as string | undefined) ?? null

  // 3) Rate-limit per-IP.
  const ipKey = normalizeIp(xff, directIp) || "unknown"
  if (!limiter.check(ipKey)) {
    console.log(`[stock-notify] rate-limit ületatud ip=${ipKey}`)
    res.status(429).json({ ok: false, error: "too many requests" })
    return
  }

  try {
    await recordStockNotify({
      productId,
      handle,
      email: email as string,
      locale,
      xff,
      ip: directIp,
      userAgent: ua,
    })
    // 4) Alati geneeriline vastus (ei paljasta, kas rida oli juba olemas).
    res.status(200).json({ ok: true })
  } catch (e) {
    console.error("[stock-notify] recordStockNotify ebaõnnestus:", e)
    res.status(500).json({ ok: false, error: "subscribe failed" })
  }
}
