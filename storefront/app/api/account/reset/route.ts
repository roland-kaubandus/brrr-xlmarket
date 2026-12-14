import { NextRequest } from "next/server"
import { medusaProxy } from "@/lib/medusa-proxy"
import { jsonCL } from "@/lib/json-response"
import { isValidEmail } from "@/lib/validation"

// Parooli-taastamise PÄRING (LEID 2, 2026-12-14). Klient saadab e-posti → Medusa
// POST /auth/customer/emailpass/reset-password genereerib tokeni + emitib auth.password_reset
// (subscriber saadab kirja). SAMA-ORIGIN (LEID 1 muster).
//
// TURVALISUS:
//  - EI PALJASTA konto olemasolu: Medusa route ise tagastab 201 ka olematu aadressi korral
//    (throwOnError:false). Meie tagastame ALATI 200 + geneeriline sõnum, sõltumata tulemusest.
//  - Rate-limit (IP, parim-püüd per-instance): väldib massi-päringuid.
//  - locale → metadata (subscriber loeb kirja keele + ehitab õige /{locale}/ lingi).

// Per-instance (per-worker) best-effort IP-limiiter: 5 päringut / 15 min akna kohta.
// Mitte-jagatud (5 PM2 workerit) → parim-püüd, mitte range garantii; Medusa no-leak + email-gate
// on peamised kaitsed. Mälu-kasv piiratud: aken puhastatakse laisalt.
const WINDOW_MS = 15 * 60 * 1000
const MAX_PER_WINDOW = 5
const hits = new Map<string, number[]>()

function rateLimited(ip: string): boolean {
  const now = Date.now()
  const arr = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS)
  arr.push(now)
  hits.set(ip, arr)
  if (hits.size > 5000) {
    // laisk puhastus — väldi piiramatut kasvu
    for (const [k, v] of hits) if (v.every((t) => now - t >= WINDOW_MS)) hits.delete(k)
  }
  return arr.length > MAX_PER_WINDOW
}

export async function POST(req: NextRequest) {
  const ip =
    (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
    req.headers.get("x-real-ip") ||
    "unknown"

  let body: { email?: unknown; locale?: unknown }
  try {
    body = await req.json()
  } catch {
    return jsonCL({ ok: true }, { status: 200 }) // no-leak: ka vigane keha → geneeriline ok
  }
  const { email } = body
  const locale = body.locale === "et" || body.locale === "en" ? body.locale : "et"

  // Geneeriline õnnestumis-vastus (no-leak) ANNAME ALATI, ka kui email vigane või rate-limit.
  const generic = () => jsonCL({ ok: true }, { status: 200 })

  if (!isValidEmail(email)) return generic()
  if (rateLimited(ip)) return generic()

  try {
    await medusaProxy("/auth/customer/emailpass/reset-password", {
      method: "POST",
      body: JSON.stringify({ identifier: email, metadata: { locale } }),
    })
  } catch {
    // Serveri-viga ei paljastata kliendile (no-leak) — logitakse serveris.
    console.error("[account/reset] medusa reset-password päring ebaõnnestus")
  }
  return generic()
}
