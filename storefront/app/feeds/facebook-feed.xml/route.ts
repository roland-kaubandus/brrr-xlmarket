import { NextResponse } from "next/server"

// GET /feeds/facebook-feed.xml — AVALIK URL, mida Meta Commerce (scheduled feed) tõmbab.
// Proxy'b server-side Medusa backend-route'ile (/store/facebook-feed), lisab publishable-key.
// Faili genereerib öine import-pipeline hostil → medusa /data volume.
// Meta katalog + feed-URL ühendamine = PÄRAST launch'i (cutover-checklist).

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const MEDUSA_URL = process.env.NEXT_PUBLIC_MEDUSA_URL || "http://127.0.0.1:9001"
const API_KEY = process.env.NEXT_PUBLIC_MEDUSA_KEY || ""

export async function GET() {
  const upstream = await fetch(`${MEDUSA_URL}/store/facebook-feed`, {
    headers: API_KEY ? { "x-publishable-api-key": API_KEY } : {},
    cache: "no-store",
  })

  if (!upstream.ok) {
    return NextResponse.json(
      { error: "feed_unavailable", upstream: upstream.status },
      { status: upstream.status === 503 ? 503 : 502 }
    )
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  })
}
