/**
 * /api/admin/xl-stock — Oma-lao seis (GET) + käsitsi-liikumine (POST).
 *
 * GET  → backend /admin/xl-stock (list). Roll: iga admin (lugemine).
 * POST { variant_id, sku?, delta, reason, unit_cost_net_cents?, note?, ref? }
 *   → backend /admin/xl-stock. Roll: admin VÕI ladu. Logitakse (logAction, undo-nähtav).
 *   actor = sessiooni e-post (HARD #8: päris-isik VÕI claude-code-test, EI teeselda).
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

export async function GET(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  const all = req.nextUrl.searchParams.get("all") === "1" ? "?all=1" : ""
  try {
    const result = await medusaAdminFetch(`/admin/xl-stock${all}`)
    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "list failed" }, { status: 502 })
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })

  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "ladu"])) {
    return NextResponse.json({ ok: false, error: "Laoseis: ainult admin või ladu" }, { status: 403 })
  }

  let body: Record<string, any>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  const variantId = String(body.variant_id ?? "").trim()
  const delta = Number(body.delta)
  const reason = String(body.reason ?? "").trim()
  if (!variantId) return NextResponse.json({ ok: false, error: "variant_id required" }, { status: 400 })
  if (!Number.isInteger(delta) || delta === 0) return NextResponse.json({ ok: false, error: "delta vigane" }, { status: 400 })

  try {
    const result = await medusaAdminFetch<{ ok: boolean; movement_id?: string; state?: any; error?: string }>(
      "/admin/xl-stock",
      {
        method: "POST",
        body: {
          variant_id: variantId,
          sku: body.sku ?? null,
          delta,
          reason,
          unit_cost_net_cents: body.unit_cost_net_cents ?? null,
          note: body.note ?? null,
          ref: body.ref ?? null,
          actor: session.email,
        },
      }
    )
    await logAction({
      session,
      channel: "api",
      action: `stock.${reason}`,
      entityType: "variant",
      entityId: variantId,
      detail: { delta, reason, unit_cost_net_cents: body.unit_cost_net_cents ?? null, movement_id: result.movement_id },
      ip: clientIp(req),
    })
    return NextResponse.json(result, { status: result.ok ? 200 : 400 })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "movement failed" }, { status: 502 })
  }
}
