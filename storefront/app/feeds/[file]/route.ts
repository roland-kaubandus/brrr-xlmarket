import { NextResponse } from "next/server"

// GET /feeds/<failinimi> — locale-feedide avalik proxy (EN/RU jne). ET jääb staatilistele
// route'idele (app/feeds/google-feed.xml, facebook-feed.xml, osta-ee.xml) — Next.js valib
// täpse staatilise segmendi enne dünaamilist [file], seega need ei konflikti.
//
// LOCALE (Tarmo 2027-01-01, HARD RULE #14): uus keel = üks rida FEED_MAP-is (0 muud koodi).
// RU on juba ette lisatud → RU käivitumisel pole siin koodimuudatust vaja. Proxy'b server-side
// Medusa backend-route'ile (/store/<x>-feed?locale=<y>), lisab publishable-key.
// Faili genereerib öine import-pipeline [7.8] → medusa /data volume.

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const MEDUSA_URL = process.env.NEXT_PUBLIC_MEDUSA_URL || "http://127.0.0.1:9001"
const API_KEY = process.env.NEXT_PUBLIC_MEDUSA_KEY || ""

// avalik failinimi → { backend-route, locale }. Lisa uus keel = üks rida.
const FEED_MAP: Record<string, { path: string; locale: string }> = {
  "google-feed-en.xml": { path: "google-feed", locale: "en" },
  "google-feed-ru.xml": { path: "google-feed", locale: "ru" },
  "facebook-feed-en.xml": { path: "facebook-feed", locale: "en" },
  "facebook-feed-ru.xml": { path: "facebook-feed", locale: "ru" },
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ file: string }> }
) {
  const { file } = await params
  const entry = FEED_MAP[file]
  if (!entry) {
    return NextResponse.json({ error: "feed_not_found", file }, { status: 404 })
  }

  const upstream = await fetch(
    `${MEDUSA_URL}/store/${entry.path}?locale=${entry.locale}`,
    {
      headers: API_KEY ? { "x-publishable-api-key": API_KEY } : {},
      cache: "no-store",
    }
  )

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
