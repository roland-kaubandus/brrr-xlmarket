/**
 * POST /xl-admin/aruanne/resolve-refund
 *
 * Ebaõnnestunud tagastusmakse KÄSITSI-LAHENDUS (pangaülekanne) — proxy backend
 * `/admin/xl-refund-resolve` teenuskonto-tokeniga. Actor = admin-sessiooni email
 * (HARD RULE #8: Claude Code test = claude-code-test@xlmarket.ee, MITTE inimene).
 *
 * Body (resolve): { refund_id, transfer_date: "YYYY-MM-DD", note? }
 * Body (undo):    { undo: true, log_id }
 */
import { NextRequest, NextResponse } from "next/server"
import { readAdminSession } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"

export const dynamic = "force-dynamic"

export async function POST(req: NextRequest): Promise<NextResponse> {
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 })

  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ ok: false, error: "vigane päring" }, { status: 400 })
  }

  try {
    const r = await medusaAdminFetch<{ ok: boolean; [k: string]: unknown }>("/admin/xl-refund-resolve", {
      method: "POST",
      body: {
        ...body,
        actor_email: session.email,
        actor_role: session.role,
      },
    })
    return NextResponse.json(r, { status: r.ok ? 200 : 400 })
  } catch (e) {
    const msg = e instanceof Error ? e.message : "lahendamine ebaõnnestus"
    return NextResponse.json({ ok: false, error: msg }, { status: 502 })
  }
}
