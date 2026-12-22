/**
 * /api/admin/orders/return-photos — XL Admin: kliendi tagastuse fotode VAATAMINE (TASK 2, viil 6).
 *
 * GET ?order_id=<id>  → { ok, photos: [{ return_id, url, content_type, bytes, created_at }] }
 *
 * Fotod on PRIVAATSES Scaleway bucketis (isikuandmed — aadressid, näod, kodu). Siin
 * genereeritakse AJUTINE signeeritud URL (getPrivateSignedUrl, 5 min) — URL aegub, ei jää
 * logidesse ega ajalukku. Backend tagastab ainult object_key; URL ei lahku serverist peale vastust.
 *
 * ROLL: admin VÕI müük (tagastuse-töö). Lugemine logitakse (logAction).
 */
import { NextRequest, NextResponse } from "next/server"
import { readAdminSession, sessionHasRole } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getMissingAdminEnv } from "@/lib/admin-env"
import { logAction } from "@/lib/admin-actions"
import { isObjectStorageConfigured, getPrivateSignedUrl } from "@/lib/object-storage"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

function clientIp(req: NextRequest): string | null {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || null
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })

  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "müük"])) {
    return NextResponse.json({ ok: false, error: "Tagastuse fotod: ainult admin või müük" }, { status: 403 })
  }

  const orderId = (new URL(req.url).searchParams.get("order_id") || "").trim()
  if (!orderId) return NextResponse.json({ ok: false, error: "order_id required" }, { status: 400 })

  if (!isObjectStorageConfigured()) {
    return NextResponse.json({ ok: true, photos: [], storage_disabled: true })
  }

  try {
    const data = await medusaAdminFetch<{ ok: boolean; photos?: any[] }>(
      `/admin/xl-return-photos?order_id=${encodeURIComponent(orderId)}`,
      { method: "GET" }
    )
    const rows = data.photos || []
    const photos = await Promise.all(
      rows.map(async (p) => {
        let url: string | null = null
        try {
          url = await getPrivateSignedUrl(String(p.object_key), 300)
        } catch {
          url = null
        }
        return {
          return_id: p.return_id,
          content_type: p.content_type,
          bytes: p.bytes,
          created_at: p.created_at,
          url,
        }
      })
    )

    await logAction({
      session,
      channel: "api",
      action: "return.photos_viewed",
      entityType: "order",
      entityId: orderId,
      detail: { count: photos.length },
      ip: clientIp(req),
    })

    return NextResponse.json({ ok: true, photos })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "read failed" }, { status: 502 })
  }
}
