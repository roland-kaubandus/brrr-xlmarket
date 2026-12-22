/**
 * return-link.ts — kliendi tagastusvormi SIGNEERITUD LINK (TASK 2, viil 3).
 *
 * Tellimuse-kinnituskirjas on link `/{locale}/tagastus/{orderId}?t={token}`.
 * Klient EI ole sisse logitud → signeeritud token tõestab, et link tuli MEIE
 * kirjast (saadetud tellimuse e-posti aadressile). Ilma tokenita ei saa keegi
 * esitada tagastust suvalise order_id peale.
 *
 * SSoT: SAMA loogika on storefront/lib/return-link.ts-is (eri pakett, ei saa
 * importida üle piiri — nagu return-taxonomy). Mõlemad kasutavad JWT_SECRET-i
 * jagatud HMAC-saladusena. Domeeni-prefiks "return-link:v1" eraldab selle
 * kasutuse muudest JWT_SECRET-i allkirjadest (ei ristu admin-cookie'ga).
 *
 * Token-vorming:  "<exp>.<sigB64url>"
 *   exp    = unix-sekundid (aegumine)
 *   sig    = HMAC-SHA256(`return-link:v1:${orderId}:${exp}`, JWT_SECRET), base64url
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

/** Ehita täis-URL tagastusvormile (kirjas kasutatav). */
export function buildReturnUrl(opts: {
  orderId: string
  locale?: string
  storeUrl?: string
  ttlDays?: number
}): string {
  const base = (opts.storeUrl || process.env.STORE_URL || "https://staging.xlmarket.ee").replace(/\/+$/, "")
  const locale = opts.locale || "et"
  const token = signReturnToken(opts.orderId, opts.ttlDays)
  return `${base}/${locale}/tagastus/${encodeURIComponent(opts.orderId)}?t=${encodeURIComponent(token)}`
}
