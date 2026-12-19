/**
 * /api/admin/xl-users — storefront proxy → Medusa backend /admin/xl-users (B.5).
 *
 * Kaks-kihiline auth (sama muster kui review-bucket): (1) storefront admin-cookie
 * (readAdminSession) + ROLLI-värav 'admin', (2) medusaAdminFetch (backend teenuskonto).
 * Backend kontrollib rolli UUESTI (actor_role body's — kaitse-sügavus).
 *
 * KÕIK mutatsioonid logitakse logAction SSoT-iga (kes/millal/mis — HARD RULE #6).
 */

import { NextRequest, NextResponse } from "next/server"
import { readAdminSession, sessionHasRole } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getMissingAdminEnv } from "@/lib/admin-env"
import { logAction } from "@/lib/admin-actions"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

function envGuard(): NextResponse | null {
  const missing = getMissingAdminEnv()
  if (missing.length) {
    return NextResponse.json(
      { ok: false, error: `Serveri seadistus puudulik. Puuduvad env-id: ${missing.join(", ")}` },
      { status: 503 }
    )
  }
  return null
}

function clientIp(req: NextRequest): string | null {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || null
}

export async function GET(): Promise<NextResponse> {
  const envErr = envGuard()
  if (envErr) return envErr
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  // Loend ei ole tundlik (ilma password_hash'ita) — iga admin näeb; mutatsioon = ainult admin.
  if (!sessionHasRole(session, ["admin"])) {
    return NextResponse.json({ ok: false, error: "Ainult admin-roll" }, { status: 403 })
  }
  try {
    const data = await medusaAdminFetch("/admin/xl-users", { method: "GET" })
    return NextResponse.json(data)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "proxy failed" }, { status: 502 })
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const envErr = envGuard()
  if (envErr) return envErr
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin"])) {
    return NextResponse.json({ ok: false, error: "Ainult admin-roll saab kasutajaid luua" }, { status: 403 })
  }
  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  try {
    const data = await medusaAdminFetch<{
      ok: boolean
      user?: { id?: string; email?: string; role?: string }
      invite?: { token: string; expires_at: string; purpose: string } | null
    }>(
      "/admin/xl-users",
      { method: "POST", body: { ...body, actor_role: session.role, actor_detail: session.email } }
    )
    if (data.ok && data.user) {
      // HARD RULE #11: token EI lähe logisse ega Telegrami — ainult lipp et kutse loodi.
      await logAction({
        session,
        action: "user.create",
        entityType: "user",
        entityId: data.user.id,
        detail: { email: data.user.email, role: data.user.role, invited: !!data.invite },
        ip: clientIp(req),
        telegram: true,
        telegramText: `👤 XL Admin: uus kasutaja ${data.user.email} (${data.user.role})${data.invite ? " — kutse-link loodud" : ""} · lõi ${session.email}`,
      })
    }
    // data.invite (token) voolab UI-sse — admin ehitab lingi brauseris; EI logita.
    return NextResponse.json(data)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "proxy failed" }, { status: 502 })
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  const envErr = envGuard()
  if (envErr) return envErr
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin"])) {
    return NextResponse.json({ ok: false, error: "Ainult admin-roll saab kasutajaid muuta" }, { status: 403 })
  }
  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  try {
    const data = await medusaAdminFetch<{ ok: boolean; user?: { id?: string; email?: string; role?: string; active?: boolean } }>(
      "/admin/xl-users",
      { method: "PATCH", body: { ...body, actor_role: session.role, actor_detail: session.email } }
    )
    if (data.ok && data.user) {
      // Logi MIS muutus (parooli EI logi — ainult lipp et muudeti).
      const changed: Record<string, unknown> = {}
      if (body.role !== undefined) changed.role = data.user.role
      if (body.active !== undefined) changed.active = data.user.active
      if (body.name !== undefined) changed.name = true
      if (body.password !== undefined) changed.password_changed = true
      await logAction({
        session,
        action: "user.update",
        entityType: "user",
        entityId: data.user.id,
        detail: { email: data.user.email, ...changed },
        ip: clientIp(req),
      })
    }
    return NextResponse.json(data)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "proxy failed" }, { status: 502 })
  }
}
