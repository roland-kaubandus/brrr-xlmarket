import { NextRequest, NextResponse } from "next/server"
import { medusaProxy } from "@/lib/medusa-proxy"
import { isValidEmail } from "@/lib/validation"

// POST /api/stock-notify — "Teata, kui saabub". Edastab backendile e-posti + product_id + handle +
// locale + honeypot (website) + kliendi IP/UA (rate-limit). Backend lisab soovi-rea; kui toode tuleb
// laost tagasi, saadab ÜHE teate. Vastus geneeriline (ei leki, kas rida juba olemas).
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }

  const { email, product_id, handle, locale, website } = body
  if (!isValidEmail(email)) {
    return NextResponse.json({ ok: false, error: "Valid email is required" }, { status: 400 })
  }
  if (typeof product_id !== "string" || !product_id) {
    return NextResponse.json({ ok: false, error: "product_id required" }, { status: 400 })
  }

  const xff = req.headers.get("x-forwarded-for") || ""
  const ua = req.headers.get("user-agent") || ""

  try {
    const r = await medusaProxy("/store/stock-notify", {
      method: "POST",
      headers: { "x-forwarded-for": xff, "user-agent": ua },
      body: JSON.stringify({
        email,
        product_id,
        handle: typeof handle === "string" ? handle : null,
        locale: typeof locale === "string" ? locale : "et",
        website: typeof website === "string" ? website : "",
      }),
    })
    const data = await r.json().catch(() => ({}))
    return NextResponse.json(data, { status: r.status })
  } catch {
    return NextResponse.json({ ok: false, error: "Failed to connect to server" }, { status: 503 })
  }
}
