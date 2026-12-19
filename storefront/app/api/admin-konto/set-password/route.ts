/**
 * /api/admin-konto/set-password — AVALIK (ilma sessioonita): token + parool → sea parool (B.5).
 *
 * Lõpetab kutse/taastuse: backend kontrollib tokeni, seab hash'i, kustutab tokeni, active=true.
 * Kaitse = token ise. logAction (user.activate, self-service kanal) + Telegram (nähtavus).
 * HARD RULE #11: token+parool kehas, EI logita.
 */

import { NextRequest, NextResponse } from "next/server"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { logAction } from "@/lib/admin-actions"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

function clientIp(req: NextRequest): string | null {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || null
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: { token?: unknown; password?: unknown }
  try {
    body = (await req.json()) as { token?: unknown; password?: unknown }
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  const token = typeof body.token === "string" ? body.token : ""
  const password = typeof body.password === "string" ? body.password : ""
  if (!token) return NextResponse.json({ ok: false, error: "token puudub" }, { status: 400 })
  if (password.length < 8) {
    return NextResponse.json({ ok: false, error: "Parool peab olema vähemalt 8 tähemärki" }, { status: 400 })
  }
  try {
    const data = await medusaAdminFetch<{ ok: boolean; email?: string; purpose?: string; error?: string }>(
      "/admin/xl-users/set-password",
      { method: "POST", body: { token, password } }
    )
    if (data.ok && data.email) {
      const isReset = data.purpose === "reset"
      await logAction({
        actorEmail: data.email,
        actorRole: null,
        channel: "self-service",
        action: isReset ? "user.password_reset" : "user.activate",
        entityType: "user",
        detail: { email: data.email, purpose: data.purpose || "invite" },
        ip: clientIp(req),
        telegram: true,
        telegramText: `✅ XL Admin: ${data.email} ${isReset ? "lähtestas parooli" : "aktiveeris konto"} (ise, lingilt)`,
      })
    }
    return NextResponse.json(data, { status: data.ok ? 200 : 400 })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "set-password failed" }, { status: 502 })
  }
}
