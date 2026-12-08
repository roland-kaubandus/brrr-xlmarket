import { NextRequest, NextResponse } from "next/server"
import { medusaProxy } from "@/lib/medusa-proxy"
import { isValidEmail } from "@/lib/validation"

// POST /api/newsletter/cart-capture — pooleli jäetud korvi püüdmine (osa B). Kassas e-post sisestatud
// + tellimus veel pooleli → salvesta korv (meeldetuletus 1h + 24h). Mitte-blokeeriv kassas.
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
    const r = await medusaProxy("/store/newsletter/cart-capture", {
      method: "POST",
      headers: { "content-type": "application/json" },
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
