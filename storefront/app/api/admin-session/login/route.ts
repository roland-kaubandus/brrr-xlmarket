import { NextRequest, NextResponse } from "next/server"
import { ADMIN_COOKIE_OPTIONS, checkCredentials, signAdminToken, type AdminRole } from "@/lib/admin-session"
import { getMissingAdminEnv } from "@/lib/admin-env"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { logAction } from "@/lib/admin-actions"

export const dynamic = "force-dynamic"

function clientIp(req: NextRequest): string | null {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    null
  )
}

// DB-kasutaja login-kontroll (B.5) — backend-proxy teenuskonto-tokeniga.
async function verifyDbUser(
  email: string,
  password: string
): Promise<{ email: string; role: AdminRole; name?: string } | null> {
  try {
    const r = await medusaAdminFetch<{
      ok: boolean
      user?: { email: string; role: AdminRole; name?: string }
    }>("/admin/xl-users/verify", { method: "POST", body: { email, password } })
    if (r.ok && r.user) return r.user
    return null
  } catch {
    // Backend/tabel maas → ära blokeeri env-hädaabi-loginit (allpool).
    return null
  }
}

interface LoginBody {
  email?: unknown
  password?: unknown
}

export async function POST(req: NextRequest) {
  // FAIL-LOUD: puuduvad env-id → selge 503 koos nimedega (mitte 500 signAdminToken'ist).
  const missingEnv = getMissingAdminEnv()
  if (missingEnv.length) {
    return NextResponse.json(
      { ok: false, error: `Serveri seadistus puudulik. Puuduvad env-id: ${missingEnv.join(", ")}` },
      { status: 503 }
    )
  }

  let body: LoginBody
  try {
    body = (await req.json()) as LoginBody
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }

  const email = typeof body.email === "string" ? body.email : ""
  const password = typeof body.password === "string" ? body.password : ""

  if (!email || !password) {
    return NextResponse.json({ ok: false, error: "Missing credentials" }, { status: 400 })
  }

  // 1) PÄRIS DB-kasutaja (igapäevatöö) — roll DB-st.
  const dbUser = await verifyDbUser(email, password)
  if (dbUser) {
    const token = await signAdminToken(dbUser.email, dbUser.role, { channel: "db", name: dbUser.name })
    const res = NextResponse.json({ ok: true, email: dbUser.email, role: dbUser.role })
    res.cookies.set({ ...ADMIN_COOKIE_OPTIONS, value: token })
    return res
  }

  // 2) ENV-HÄDAABI-LOGIN (tarmo@naissaar.eu) — turvavõrk ka pärast DB-kasutajaid (Tarmo 2026-12-19).
  //    Roll 'admin', kanal 'emergency-env'. IGA kasutus → action-log + Telegram (nähtavus).
  const envUser = checkCredentials(email, password)
  if (envUser) {
    const token = await signAdminToken(envUser.email, "admin", { channel: "emergency-env" })
    const res = NextResponse.json({ ok: true, email: envUser.email, role: "admin", emergency: true })
    res.cookies.set({ ...ADMIN_COOKIE_OPTIONS, value: token })
    await logAction({
      actorEmail: envUser.email,
      actorRole: "admin",
      channel: "emergency-env",
      action: "login.emergency",
      entityType: "session",
      ip: clientIp(req),
      money: false,
      telegramText: `🚨 XL Admin HÄDAABI-LOGIN (env): ${envUser.email} — IP ${clientIp(req) ?? "?"}`,
    })
    return res
  }

  // small constant-ish delay to slow brute-force attempts
  await new Promise((r) => setTimeout(r, 400))
  return NextResponse.json({ ok: false, error: "Invalid email or password" }, { status: 401 })
}
