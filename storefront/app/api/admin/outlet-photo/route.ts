/**
 * /api/admin/outlet-photo — Outlet-kuulutuse fotode üleslaadimine (AVALIK bucket).
 * ADMIN-ONLY (readAdminSession + roll admin/ladu/müük). Outlet-toode on POOD-nähtav →
 * fotod lähevad AVALIKKU bucketisse (erinevalt tagastus-fotodest, mis on PRIVAATSED isikuandmed).
 *
 * POST multipart:  photos=<File>[] (kuni 4), ref=<return_id|batch-key> (valikuline, võtme-nimeruum)
 *   → { ok, urls: string[], errors: string[] }
 *
 * Sama upload-guard SSoT mis tagastus-route (validateUploadFile: ≤8MB, pildi-tüüp; rateLimit per IP).
 * Fotod → webp (putImage teisendab). Tagastab otse-URL-id (avalik ACL public-read).
 */
import { NextRequest, NextResponse } from "next/server"
import { readAdminSession, sessionHasRole } from "@/lib/admin-session"
import { isObjectStorageConfigured, putImage } from "@/lib/object-storage"
import { validateUploadFile, rateLimit, clientIp } from "@/lib/upload-guard"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"
export const maxDuration = 30

const MAX_OUTLET_PHOTOS = 4

function slugRef(v: string): string {
  return (v || "tmp").toLowerCase().trim().replace(/[^a-z0-9_-]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "tmp"
}

export async function POST(req: NextRequest) {
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!sessionHasRole(session, ["admin", "ladu", "müük"]))
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 })
  if (!isObjectStorageConfigured())
    return NextResponse.json({ ok: false, error: "Objekt-salvestus EI ole seadistatud (SCW_* env puudub)" }, { status: 503 })

  const ip = clientIp(req.headers)
  const rl = rateLimit(`outlet-photo:${ip}`, 20, 10 * 60 * 1000)
  if (!rl.ok) return NextResponse.json({ ok: false, error: "Liiga palju päringuid, proovi hiljem" }, { status: 429 })

  const form = await req.formData().catch(() => null)
  if (!form) return NextResponse.json({ ok: false, error: "Vigane vorm" }, { status: 400 })

  const ref = slugRef(String(form.get("ref") || "tmp"))
  const files = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0)
  if (files.length === 0) return NextResponse.json({ ok: false, error: "Ükski foto ei laaditud" }, { status: 400 })

  const urls: string[] = []
  const errors: string[] = []
  const ts = Date.now()
  let idx = 0
  for (const file of files.slice(0, MAX_OUTLET_PHOTOS)) {
    const one = new FormData()
    one.set("image", file)
    const v = await validateUploadFile(one, "image")
    if (!v.ok) {
      errors.push(`${file.name || "foto"}: ${(v as { error: string }).error}`)
      continue
    }
    const okv = v as { ok: true; buffer: Buffer }
    try {
      const key = `outlet/${ref}/${ts}-${idx}.webp`
      const put = await putImage({ key, data: okv.buffer, visibility: "public", maxDim: 1600 })
      urls.push(put.url)
      idx++
    } catch {
      errors.push(`${file.name || "foto"}: üleslaadimine ebaõnnestus`)
    }
  }

  return NextResponse.json({ ok: urls.length > 0, urls, errors })
}
