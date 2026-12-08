/**
 * /api/admin/newsletter — storefront proxy → Medusa backend /admin/newsletter.
 *
 * Kaks-kihiline auth (sama muster kui /api/admin/review-bucket): (1) storefront admin-cookie
 * (readAdminSession), (2) backend admin-token (medusaAdminFetch). PII (e-post) → ainult admin.
 *
 * GET              → JSON { stats, total, rows } (filtrid q/status/source/limit/offset edastatakse)
 * GET ?format=csv  → text/csv allalaadimine (export=1: KÕIK vastavad read; GDPR: ainult admin)
 */

import { NextRequest, NextResponse } from "next/server"
import { readAdminSession } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getMissingAdminEnv } from "@/lib/admin-env"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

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

interface NewsletterRow {
  id: string
  email: string
  locale: string | null
  source: string | null
  status: string | null
  created_at: string | null
  confirmed_at: string | null
  unsubscribed_at: string | null
  consent_text_version: string | null
}
interface NewsletterData {
  table_exists: boolean
  stats: unknown
  total: number
  rows: NewsletterRow[]
}

// Edasta ainult lubatud filtrid (ei lase suvalisi query-parameetreid backendi).
function buildQuery(sp: URLSearchParams, extra: Record<string, string> = {}): string {
  const out = new URLSearchParams()
  for (const k of ["q", "status", "source", "limit", "offset"]) {
    const v = sp.get(k)
    if (v != null && v !== "") out.set(k, v)
  }
  for (const [k, v] of Object.entries(extra)) out.set(k, v)
  const s = out.toString()
  return s ? `?${s}` : ""
}

// RFC 4180 CSV-väli: jutumärgista kui sisaldab koma/jutumärki/reavahetust; sisejutumärk → topelt.
function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export async function GET(req: NextRequest) {
  const envErr = envGuard()
  if (envErr) return envErr
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })

  const sp = req.nextUrl.searchParams
  const wantsCsv = sp.get("format") === "csv"

  try {
    if (wantsCsv) {
      // export=1 → backend tagastab KÕIK vastavad read (leheküljestuseta); siit ehitame CSV.
      const data = await medusaAdminFetch<NewsletterData>(
        `/admin/newsletter${buildQuery(sp, { export: "1" })}`,
        { cache: "no-store" }
      )
      const header = [
        "E-post", "Allikas", "Staatus", "Keel",
        "Liitunud", "Kinnitatud", "Loobunud", "Nõusoleku versioon",
      ]
      const lines = [header.map(csvCell).join(",")]
      for (const r of data.rows || []) {
        lines.push([
          r.email, r.source, r.status, r.locale,
          r.created_at, r.confirmed_at, r.unsubscribed_at, r.consent_text_version,
        ].map(csvCell).join(","))
      }
      // UTF-8 BOM → Excel tunneb täpitähed (õ/ä/ö/ü) õigesti ära.
      const body = "﻿" + lines.join("\r\n") + "\r\n"
      const stamp = new Date().toISOString().slice(0, 10)
      return new NextResponse(body, {
        status: 200,
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="uudiskiri-tellijad-${stamp}.csv"`,
          "cache-control": "no-store",
        },
      })
    }

    const data = await medusaAdminFetch<NewsletterData>(
      `/admin/newsletter${buildQuery(sp)}`,
      { cache: "no-store" }
    )
    return NextResponse.json({ ok: true, data })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 502 }
    )
  }
}
