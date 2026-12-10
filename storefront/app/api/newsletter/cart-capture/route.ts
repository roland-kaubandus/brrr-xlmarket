import { NextRequest, NextResponse } from "next/server"
import { medusaProxy } from "@/lib/medusa-proxy"
import { isValidEmail } from "@/lib/validation"

// POST /api/newsletter/cart-capture — pooleli jäetud korvi püüdmine (osa B). Kassas e-post sisestatud
// + tellimus veel pooleli → salvesta korv (meeldetuletus 30 min + 24h, CART_REMINDER_DELAYS_MIN).
// Mitte-blokeeriv kassas.
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  const { cart_id, email, locale } = body
  if (!isValidEmail(email)) {
    return NextResponse.json({ error: "Valid email is required" }, { status: 400 })
  }
  if (typeof cart_id !== "string" || !cart_id.trim()) {
    return NextResponse.json({ error: "cart_id is required" }, { status: 400 })
  }

  try {
    // NB: content-type't EI edastata siit — medusaProxy seab "Content-Type: application/json"
    // ise. Lowercase "content-type" siin põrkuks selle uppercase võtmega → undici liidaks
    // "application/json, application/json" → Medusa body-parser ei tunne → tühi req.body →
    // email=undefined → 400 "valid email required" (kogu abandoned_cart ahel suri vaikselt).
    const r = await medusaProxy("/store/newsletter/cart-capture", {
      method: "POST",
      body: JSON.stringify({
        cart_id,
        email,
        locale: typeof locale === "string" ? locale : "et",
      }),
    })
    const data = await r.json().catch(() => ({}))
    return NextResponse.json(data, { status: r.status })
  } catch {
    return NextResponse.json({ error: "Failed to connect to server" }, { status: 503 })
  }
}
