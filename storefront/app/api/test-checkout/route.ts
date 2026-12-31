/**
 * POST /api/test-checkout — GATED test-makseviis (Järk 2 acceptance, Tarmo 2026-12-31).
 *
 * EESMÄRK: lõpeta ostukorv päris poe kaudu ILMA päris-makseta, et tõestada kliendivaade otsast
 * lõpuni (tellimus → kinnitusmeil → XL Admin täitmine). Kasutab Medusa `pp_system_default` test-
 * provaiderit (auto-autoriseerib ilma rahata).
 *
 * 🔒 KOLM VÄRAVAT — KÕIK PEAVAD KEHTIMA KORRAGA, muidu 404 (route "ei eksisteeri"):
 *   1. ENV-LIPP:        process.env.XL_TEST_PAYMENT_ENABLED === "true"  (seatud AINULT staging Coolify env)
 *   2. STAGING-HOST:    Host-päis sisaldab "staging."                   (prod host = xlmarket.ee → EI)
 *   3. TEST-IDENTITEET: xlm_admin_session küpsis = claude-code-test@xlmarket.ee  (HARD RULE #8)
 *
 * Prod-is (env-lipp puudub + host ei ole staging) → ükski klient ei saa seda teed kasutada → 404.
 * Smoke-test (S-TESTPAY-404) tõestab: ilma kolme väravata → 404. Reegel: reports/kokkulepped.md.
 */
import { NextRequest, NextResponse } from "next/server"
import { medusaProxy } from "@/lib/medusa-proxy"
import { isValidId } from "@/lib/validation"
import { readAdminSession } from "@/lib/admin-session"

const TEST_IDENTITY = "claude-code-test@xlmarket.ee"

function notFound() {
  // 404 = "route ei eksisteeri" (prod-is/ilma liputa). Tahtlik — mitte 403.
  return NextResponse.json({ error: "Not found" }, { status: 404 })
}

export async function POST(req: NextRequest) {
  // ── VÄRAV 1: env-lipp (staging-only) ──
  if (process.env.XL_TEST_PAYMENT_ENABLED !== "true") return notFound()

  // ── VÄRAV 2: staging-host (prod host ei sisalda "staging.") ──
  const host = (req.headers.get("host") || "").toLowerCase()
  if (!host.includes("staging.")) return notFound()

  // ── VÄRAV 3: test-identiteet (claude-code-test) ──
  const session = await readAdminSession()
  if (!session || session.email.toLowerCase() !== TEST_IDENTITY) return notFound()

  // ── Kõik kolm väravat läbitud → test-makse-voog ──
  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }
  const { cart_id } = body
  if (!isValidId(cart_id)) {
    return NextResponse.json({ error: "cart_id is required and must be a valid ID" }, { status: 400 })
  }

  try {
    // (1) Taga makse-kollektsioon (idempotentne sama cart_id → sama kollektsioon).
    const collectionRes = await medusaProxy("/store/payment-collections", {
      method: "POST",
      body: JSON.stringify({ cart_id }),
    })
    if (!collectionRes.ok) {
      return NextResponse.json(await collectionRes.json(), { status: collectionRes.status })
    }

    // (2) Värske test-makse-sessioon pp_system_default-iga (auto-autoriseerib ILMA rahata).
    const refreshRes = await medusaProxy(`/store/carts/${cart_id}/payment-refresh`, {
      method: "POST",
      body: JSON.stringify({ provider_id: "pp_system_default" }),
    })
    if (!refreshRes.ok) {
      return NextResponse.json(await refreshRes.json(), { status: refreshRes.status })
    }

    // (3) Lõpeta ostukorv → tellimus. xl-complete = oma-lao-teadlik (Järk 2c): oma=0 + feed otsas → 409.
    const completeRes = await medusaProxy(`/store/carts/${cart_id}/xl-complete`, {
      method: "POST",
      timeoutMs: 15000,
    })
    const data = await completeRes.json()
    return NextResponse.json(data, { status: completeRes.status })
  } catch {
    return NextResponse.json({ error: "Failed to connect to server" }, { status: 503 })
  }
}
