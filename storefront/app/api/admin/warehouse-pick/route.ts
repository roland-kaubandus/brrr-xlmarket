/**
 * /api/admin/warehouse-pick — Järk 2d: OMA-LAO PAKKIMISNIMEKIRI (proxy → backend xl-warehouse-pick).
 *
 * GET → { ok, orders: [{order_id, display_id, created_at, own_units_total, pick_units_total,
 *         items:[{line_id, sku, variant_id, product_title, own_qty, line_qty, fulfilled_qty, pick_qty}]}] }
 *       Tellimused, mille oma-laost müüdud read on veel väljastamata. Pakkija pakib → kutsub
 *       /api/admin/orders/dispatch { order_id, items:[{id:line_id, quantity:pick_qty}] } (oma osa).
 *
 * ROLL: admin | ladu (pakkimine = lao-töö). Vaatamiseks ka müük.
 */
import { NextRequest, NextResponse } from "next/server"
import { readAdminSession, sessionHasRole } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getMissingAdminEnv } from "@/lib/admin-env"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function GET(_req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length)
    return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })

  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "ladu", "müük"]))
    return NextResponse.json({ ok: false, error: "Vaatamine: ainult admin, ladu või müük" }, { status: 403 })

  try {
    const r = await medusaAdminFetch<{ ok: boolean; orders?: any[]; count?: number; error?: string }>(
      `/admin/xl-warehouse-pick`,
      { method: "GET" }
    )
    return NextResponse.json({ ok: true, orders: r.orders || [], count: r.count || 0 })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "read failed" }, { status: 502 })
  }
}
