/**
 * upload-guard.ts — JAGATUD kliendi-upload kaitse (Outlet-admin + RMA-klient).
 *
 * - validateUploadFile: ainult pildid (MIME), mitte-tühi, suuruse-cap (enne töötlust).
 * - rateLimit: lihtne per-võti (IP / kliendi-id) token-bucket spämmi vastu.
 *
 * NB: rate-limit on protsessi-sisene (in-memory). Coolify storefront = üks node-protsess
 * konteineri kohta → piisav spämmi-kiiruspiiriks. Tugevamaks (mitme-replica) → vii Redisse.
 * Fail-open EI ole siin oht: ületamine → 429, mitte vaikne läbilask.
 */
import { ALLOWED_IMAGE_MIME, MAX_UPLOAD_BYTES } from "./object-storage"

export type UploadValidation =
  | { ok: true; file: File; buffer: Buffer }
  | { ok: false; status: number; error: string }

/** Loe multipart 'image' väli, valideeri MIME + suurus, tagasta puhver. */
export async function validateUploadFile(
  formData: FormData,
  field = "image"
): Promise<UploadValidation> {
  const file = formData.get(field)
  if (!(file instanceof File)) return { ok: false, status: 400, error: `Puudub '${field}' pildiväli` }
  if (file.size === 0) return { ok: false, status: 400, error: "Tühi fail" }
  if (file.size > MAX_UPLOAD_BYTES)
    return { ok: false, status: 413, error: `Fail liiga suur (max ${Math.floor(MAX_UPLOAD_BYTES / 1024 / 1024)} MB)` }
  if (!ALLOWED_IMAGE_MIME.includes(file.type))
    return { ok: false, status: 415, error: "Lubatud ainult pildid (JPEG/PNG/WEBP/AVIF/GIF)" }
  const buffer = Buffer.from(await file.arrayBuffer())
  return { ok: true, file, buffer }
}

// ── Rate-limit (token bucket, in-memory) ──────────────────────────────────
type Bucket = { tokens: number; resetAt: number }
const buckets = new Map<string, Bucket>()

/**
 * rateLimit — tagastab { ok, retryAfter? }. key = IP või kliendi-id + tegevus.
 * limit tegevust `windowMs` akna kohta.
 */
export function rateLimit(key: string, limit: number, windowMs: number): { ok: boolean; retryAfter?: number } {
  const now = Date.now()
  const b = buckets.get(key)
  if (!b || now >= b.resetAt) {
    buckets.set(key, { tokens: limit - 1, resetAt: now + windowMs })
    return { ok: true }
  }
  if (b.tokens <= 0) return { ok: false, retryAfter: Math.ceil((b.resetAt - now) / 1000) }
  b.tokens -= 1
  return { ok: true }
}

/** clientIp — parim-pingutus kliendi IP (proxy taga). */
export function clientIp(headers: Headers): string {
  const xff = headers.get("x-forwarded-for")
  if (xff) return xff.split(",")[0].trim()
  return headers.get("x-real-ip")?.trim() || "unknown"
}

// Perioodiline koristus (väldi mälu-kasvu)
if (typeof setInterval !== "undefined") {
  const t = setInterval(() => {
    const now = Date.now()
    for (const [k, b] of buckets) if (now >= b.resetAt) buckets.delete(k)
  }, 60_000)
  // @ts-ignore unref olemas node-s
  t.unref?.()
}
