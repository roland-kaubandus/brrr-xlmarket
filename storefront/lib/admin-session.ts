import "server-only"
import { cookies } from "next/headers"
import { SignJWT, jwtVerify } from "jose"

export type AdminRole = "admin" | "ladu" | "müük"
export type AdminSession = {
  email: string
  role: AdminRole
  // kanal: 'db' = päris DB-kasutaja · 'emergency-env' = env-hädaabi-login (tarmo@naissaar.eu)
  channel?: "db" | "emergency-env"
  name?: string
  iat?: number
  exp?: number
}

export const ADMIN_COOKIE = "xlm_admin_session"
const MAX_AGE_S = 60 * 60 * 24 * 7
const VALID_ROLES: readonly AdminRole[] = ["admin", "ladu", "müük"]

function getSecret(): Uint8Array {
  const raw = process.env.ADMIN_SESSION_SECRET
  if (!raw || raw.length < 24) {
    throw new Error("ADMIN_SESSION_SECRET missing or too short (need ≥24 chars)")
  }
  return new TextEncoder().encode(raw)
}

export async function signAdminToken(
  email: string,
  role: AdminRole = "admin",
  opts: { channel?: "db" | "emergency-env"; name?: string } = {}
): Promise<string> {
  return new SignJWT({ email, role, channel: opts.channel, name: opts.name })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE_S}s`)
    .sign(getSecret())
}

export async function verifyAdminToken(token: string): Promise<AdminSession | null> {
  try {
    const { payload } = await jwtVerify(token, getSecret())
    if (typeof payload.email !== "string") return null
    // TAGASIÜHILDUVUS: vanad tokenid (enne B.5) ei kanna rolli → env-admin oli ALATI
    // täis-admin, seega vaikimisi 'admin'. Uued DB-sessioonid kannavad selget rolli.
    const role = VALID_ROLES.includes(payload.role as AdminRole) ? (payload.role as AdminRole) : "admin"
    const channel = payload.channel === "emergency-env" || payload.channel === "db" ? payload.channel : undefined
    const name = typeof payload.name === "string" ? payload.name : undefined
    return { email: payload.email, role, channel, name, iat: payload.iat, exp: payload.exp }
  } catch {
    return null
  }
}

/** Rolli-värav (storefront-pool, esmakiht). true = lubatud. */
export function sessionHasRole(session: AdminSession | null, allowed: readonly AdminRole[]): boolean {
  if (!session) return false
  return allowed.includes(session.role)
}

export async function readAdminSession(): Promise<AdminSession | null> {
  const token = (await cookies()).get(ADMIN_COOKIE)?.value
  if (!token) return null
  return verifyAdminToken(token)
}

export const ADMIN_COOKIE_OPTIONS = {
  name: ADMIN_COOKIE,
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: MAX_AGE_S,
}

interface AdminUser {
  email: string
  password: string
}

export function getAdminUsers(): AdminUser[] {
  const users: AdminUser[] = []
  // RISTO_ADMIN-slot eemaldatud 2026-06-10 (Risto offboard'itud) — vt risto-offboard-sweep.
  const tarmoEmail = process.env.TARMO_ADMIN_EMAIL
  const tarmoPass = process.env.TARMO_ADMIN_PASS
  if (tarmoEmail && tarmoPass) users.push({ email: tarmoEmail, password: tarmoPass })
  return users
}

export function checkCredentials(email: string, password: string): AdminUser | null {
  const users = getAdminUsers()
  const norm = email.trim().toLowerCase()
  for (const u of users) {
    if (u.email.toLowerCase() === norm && u.password === password) return u
  }
  return null
}
