/**
 * /api/admin/xl-users/invite — storefront proxy → backend /admin/xl-users/invite (B.5).
 *
 * Genereeri olemasolevale kasutajale uus ühekordne link: kutse (pending) VÕI parooli-taastus.
 * Admin-gate (readAdminSession + roll 'admin') + logAction (user.invite) + Telegram.
 * HARD RULE #11: token tagastatakse UI-le (link), EI logita ega Telegramita.
 */

import { NextRequest, NextResponse } from "next/server"
import { readAdminSession, sessionHasRole } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getMissingAdminEnv } from "@/lib/admin-env"
import { logAction } from "@/lib/admin-actions"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

function clientIp(req: NextRequest): string | null {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || null
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) {
    return NextResponse.json(
      { ok: false, error: `Serveri seadistus puudulik. Puuduvad env-id: ${missing.join(", ")}` },
      { status: 503 }
    )
  }
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin"])) {
    return NextResponse.json({ ok: false, error: "Ainult admin-roll saab kutseid genereerida" }, { status: 403 })
  }
  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  const purpose = body.purpose === "invite" ? "invite" : "reset"
  try {
    const data = await medusaAdminFetch<{
      ok: boolean
      token?: string
      expires_at?: string
      purpose?: string
      email?: string
    }>("/admin/xl-users/invite", {
      method: "POST",
      body: { id: body.id, purpose, actor_role: session.role },
    })
    if (data.ok && data.email) {
      await logAction({
        session,
        action: purpose === "reset" ? "user.reset_link" : "user.invite",
        entityType: "user",
        entityId: typeof body.id === "string" ? body.id : undefined,
        detail: { email: data.email, purpose },
        ip: clientIp(req),
        telegram: true,
        telegramText: `🔑 XL Admin: ${purpose === "reset" ? "parooli-taastuse" : "kutse"}-link loodud ${data.email} · ${session.email}`,
      })
    }
    // data.token voolab UI-sse (link); EI logita.
    return NextResponse.json(data)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "proxy failed" }, { status: 502 })
  }
}
