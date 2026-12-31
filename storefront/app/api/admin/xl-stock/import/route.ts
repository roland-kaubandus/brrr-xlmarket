/**
 * /api/admin/xl-stock/import — Laokauba CSV-import (dry-run + execute).
 * POST { csv:string, dry_run?:boolean } → backend /admin/xl-stock/import. Roll: admin VÕI ladu.
 * Execute logitakse (batch_id, read_ok).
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

export async function POST(req: NextRequest): Promise<NextResponse> {
  const missing = getMissingAdminEnv()
  if (missing.length) return NextResponse.json({ ok: false, error: `Env puudu: ${missing.join(", ")}` }, { status: 503 })
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "ladu"])) {
    return NextResponse.json({ ok: false, error: "CSV-import: ainult admin või ladu" }, { status: 403 })
  }
  let body: { csv?: string; dry_run?: boolean }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  const csv = String(body.csv ?? "")
  const dryRun = body.dry_run === true
  if (!csv.trim()) return NextResponse.json({ ok: false, error: "csv tühi" }, { status: 400 })

  try {
    const result = await medusaAdminFetch<{ ok: boolean; batch_id?: string; rows_ok?: number; error?: string }>(
      "/admin/xl-stock/import",
      { method: "POST", body: { csv, dry_run: dryRun, actor: session.email } }
    )
    if (!dryRun) {
      await logAction({
        session,
        channel: "api",
        action: "stock.import",
        entityType: "stock_batch",
        entityId: result.batch_id || "",
        detail: { batch_id: result.batch_id || null, rows_ok: result.rows_ok ?? null },
        ip: clientIp(req),
      })
    }
    return NextResponse.json(result, { status: result.ok ? 200 : 400 })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "import failed" }, { status: 502 })
  }
}
