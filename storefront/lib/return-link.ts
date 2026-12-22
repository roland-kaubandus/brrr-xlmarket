/**
 * return-link.ts — kliendi tagastusvormi SIGNEERITUD LINK (TASK 2, viil 3).
 *
 * SSoT-paariline backend/src/lib/return-link.ts-ile — SAMA loogika, eri pakett
 * (storefront ei saa backendi importida, nagu return-taxonomy). Mõlemad
 * kasutavad JWT_SECRET-i + prefiksit "return-link:v1".
 *
 * Storefront kasutab PEAMISELT verifyReturnToken-it: `/api/tagastus` kontrollib
 * kirjast-tulnud lingi tokenit, kui klient EI ole sisse logitud.
 *
 * Token-vorming:  "<exp>.<sigB64url>"  (vt backend-fail).
 */
import { createHmac, timingSafeEqual } from "node:crypto"

const DOMAIN = "return-link:v1"
const DEFAULT_TTL_DAYS = 30

function b64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function secret(): string {
  const s = process.env.JWT_SECRET
  if (!s || s.length < 16) throw new Error("JWT_SECRET missing or too short for return-link")
  return s
}

function sign(orderId: string, exp: number): string {
  const mac = createHmac("sha256", secret()).update(`${DOMAIN}:${orderId}:${exp}`).digest()
  return b64url(mac)
}

/** Loo signeeritud token order_id jaoks (aegub ttlDays pärast). */
export function signReturnToken(orderId: string, ttlDays: number = DEFAULT_TTL_DAYS): string {
  const exp = Math.floor(Date.now() / 1000) + ttlDays * 24 * 60 * 60
  return `${exp}.${sign(orderId, exp)}`
}

/** Kontrolli token order_id vastu. true = kehtiv (allkiri OK + pole aegunud). */
export function verifyReturnToken(orderId: string, token: string | null | undefined): boolean {
  if (!orderId || !token) return false
  const dot = token.indexOf(".")
  if (dot <= 0) return false
  const expStr = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  const exp = Number(expStr)
  if (!Number.isFinite(exp) || exp <= 0) return false
  if (Math.floor(Date.now() / 1000) > exp) return false // aegunud
  let expected: string
  try {
    expected = sign(orderId, exp)
  } catch {
    return false
  }
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}
