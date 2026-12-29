/**
 * /api/admin/slider-config — avalehe slaidri pins/excludes (XL Admin).
 *
 * Storefront proxy → backend /admin/homepage-settings (xl_setting DB SSoT, püsiv üle
 * redeploy'de — Tarmo correction 1, 2026-12-29). Gate: readAdminSession (admin-cookie).
 *
 * GET  → { ok, slider_pins, slider_excludes }
 * POST { kind: "pins" | "excludes", handles: string[] } → salvesta, busti avalehe cache.
 */
import { NextRequest, NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { readAdminSession } from "@/lib/admin-session"
import { getHomepageSettings, setHomepageSetting } from "@/lib/homepage-settings"
import { getMissingAdminEnv } from "@/lib/admin-env"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const HANDLE_RE = /^[a-z0-9][a-z0-9-]{0,80}$/

function envGuard(): NextResponse | null {
  const missing = getMissingAdminEnv()
  if (missing.length) {
    return NextResponse.json(
      { ok: false, error: `Serveri seadistus puudulik. Puuduvad env-id: ${missing.join(", ")}` },
      { status: 503 }
    )
  }
  return null
}

export async function GET() {
  const envErr = envGuard()
  if (envErr) return envErr
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  try {
    const s = await getHomepageSettings()
    return NextResponse.json({ ok: true, slider_pins: s.sliderPins, slider_excludes: s.sliderExcludes })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 502 }
    )
  }
}

export async function POST(req: NextRequest) {
  const envErr = envGuard()
  if (envErr) return envErr
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })

  let body: { kind?: unknown; handles?: unknown }
  try {
    body = (await req.json()) as { kind?: unknown; handles?: unknown }
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }

  const kind = body.kind
  if (kind !== "pins" && kind !== "excludes") {
    return NextResponse.json({ ok: false, error: "kind peab olema 'pins' või 'excludes'" }, { status: 400 })
  }
  if (!Array.isArray(body.handles)) {
    return NextResponse.json({ ok: false, error: "handles peab olema massiiv" }, { status: 400 })
  }
  const cleaned: string[] = []
  for (const raw of body.handles) {
    if (typeof raw !== "string" || !HANDLE_RE.test(raw)) {
      return NextResponse.json(
        { ok: false, error: `Vigane handle: ${String(raw).slice(0, 40)}` },
        { status: 400 }
      )
    }
    cleaned.push(raw)
  }

  try {
    const res = await setHomepageSetting(kind === "pins" ? "slider_pins" : "slider_excludes", cleaned)
    try {
      revalidatePath("/et")
      revalidatePath("/en")
    } catch {
      /* non-fatal */
    }
    return NextResponse.json({ ok: true, actor: session.email, kind, count: cleaned.length, changed: res.changed })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 502 }
    )
  }
}
