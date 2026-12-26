import { NextResponse } from "next/server"

// GET /feeds/google-feed.xml — AVALIK URL, mida Google Merchant Center tõmbab.
// Proxy'b server-side Medusa backend-route'ile (/store/google-feed), lisab publishable-key.
// Faili ennast genereerib öine import-pipeline [7.8] hostil → medusa /data volume.
// Vana VPS serveeris feede samuti /feeds/ all → sama konventsioon (osta.ee/Facebook ühtsus).
//
// URL-id feedi SEES = STORE_URL (prod xlmarket.ee); feedi-fail serveeritakse sellelt domeenilt
// (staging.xlmarket.ee/feeds/... → prod xlmarket.ee/feeds/...). GMC lisamine = PÄRAST launch'i (cutover).

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const MEDUSA_URL = process.env.NEXT_PUBLIC_MEDUSA_URL || "http://127.0.0.1:9001"
const API_KEY = process.env.NEXT_PUBLIC_MEDUSA_KEY || ""

export async function GET() {
  const upstream = await fetch(`${MEDUSA_URL}/store/google-feed`, {
    headers: API_KEY ? { "x-publishable-api-key": API_KEY } : {},
    cache: "no-store",
  })

  if (!upstream.ok) {
    // 503 (pole genereeritud) või muu → edasta staatus, et Google retry'ks (mitte 200-tühi).
    return NextResponse.json(
      { error: "feed_unavailable", upstream: upstream.status },
      { status: upstream.status === 503 ? 503 : 502 }
    )
  }

  // Voogedasta backend-vastuse keha (29 MB — ei puhverda mällu).
  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  })
}
