/**
 * /api/admin/orders/return-review — B.6 samm 2: tagastuse ülevaatuse linnukesed.
 *
 * POST { return_id, order_id?, matches?, condition_ok?, note? }
 *   → upsert xl_return_review (backend). "vastab" / "seisukord" admin-hinnang.
 *
 * ROLL: admin VÕI müük (tagastuse-hindamine = müügi/klienditoe-töö). Logitakse (logAction).
 * Samm 3 (Tarmo loogikaparandus 2026-12-20):
 *   matches===true  → AKTSEPTEERI: auto-refund + kreeditarve backend /admin/xl-return-refund kaudu
 *                     (performRefund + issueCreditNote, idempotencyKey=return_id — kordus-klikk = NO-OP).
 *   matches===false → KEELDU: keeldumiskiri kliendile /admin/xl-return-reject kaudu.
 *                     EI kreeditarvet, EI refund'i.
 */
import { NextRequest, NextResponse } from "next/server"
import { readAdminSession, sessionHasRole } from "@/lib/admin-session"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { getMissingAdminEnv } from "@/lib/admin-env"
import { logAction } from "@/lib/admin-actions"
import { DISPOSITIONS, dispositionLabel, outletConditionLabel } from "@/lib/return-taxonomy"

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
  if (!sessionHasRole(session, ["admin", "müük"])) {
    return NextResponse.json({ ok: false, error: "Tagastuse hindamine: ainult admin või müük" }, { status: 403 })
  }

  let body: {
    return_id?: string
    order_id?: string
    matches?: boolean | null
    condition_ok?: boolean | null
    note?: string | null
    disposition?: string | null
    disposition_condition?: string | null
    disposition_detail?: string | null
  }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 })
  }
  const returnId = String(body.return_id ?? "").trim()
  if (!returnId) return NextResponse.json({ ok: false, error: "return_id required" }, { status: 400 })

  const disposition = body.disposition ? String(body.disposition).trim() : null
  const dispCondition = body.disposition_condition ? String(body.disposition_condition).trim() : null

  try {
    const result = await medusaAdminFetch<{ ok: boolean; review?: any }>("/admin/xl-return-review", {
      method: "POST",
      body: {
        return_id: returnId,
        order_id: body.order_id ?? null,
        matches: body.matches ?? null,
        condition_ok: body.condition_ok ?? null,
        note: body.note ?? null,
        reviewed_by: session.email,
        reviewed_role: session.role,
        disposition,
        disposition_condition: dispCondition,
        disposition_detail: body.disposition_detail ?? null,
      },
    })

    await logAction({
      session,
      channel: "api",
      action: "return.review",
      entityType: "return",
      entityId: returnId,
      detail: {
        order_id: body.order_id ?? null,
        matches: body.matches ?? null,
        condition_ok: body.condition_ok ?? null,
        has_note: Boolean(body.note),
      },
      ip: clientIp(req),
    })

    // Part 3: KAUBA SAATUS (dispositsioon) → eraldi logi + Telegram + tööjärjekord-kirje.
    // Iga valik → automaatne järgmine samm (next_et). v1: logi + tööjärjekord (undo-nähtav),
    // EI muuda laoseisu ega loo elus-kuulutust vastuvõtu-klõpsul (Tarmo otsus 2026-12-20).
    if (disposition) {
      const disp = DISPOSITIONS.find((d) => d.code === disposition)
      const nextStep = disp?.next_et ?? ""
      const condTxt = dispCondition ? ` (${outletConditionLabel(dispCondition, "et")})` : ""
      await logAction({
        session,
        channel: "api",
        action: "return.disposition",
        entityType: "return",
        entityId: returnId,
        detail: {
          order_id: body.order_id ?? null,
          disposition,
          disposition_condition: dispCondition,
          next_step: nextStep,
        },
        ip: clientIp(req),
        telegram: true,
        telegramText: `📦 Kauba saatus ${returnId}: ${dispositionLabel(disposition, "et")}${condTxt} → ${nextStep} — ${session.email}`,
      })
    }

    // Samm 3: "vastab"=true → auto-refund (idempotentne, idempotencyKey=return_id).
    // Kordus-klikk / topelt-salvestus = backend NO-OP (performRefund tagastab already_done).
    let refund: any = null
    if (body.matches === true) {
      try {
        refund = await medusaAdminFetch<{ ok: boolean; skipped?: boolean; status?: string; already_done?: boolean; amount_cents?: number; reason?: string }>(
          "/admin/xl-return-refund",
          {
            method: "POST",
            body: {
              return_id: returnId,
              actor_email: session.email,
              actor_role: session.role,
            },
          }
        )
        await logAction({
          session,
          channel: "api",
          action: "return.refund",
          entityType: "return",
          entityId: returnId,
          detail: {
            order_id: body.order_id ?? null,
            skipped: refund?.skipped ?? null,
            status: refund?.status ?? null,
            already_done: refund?.already_done ?? null,
            amount_cents: refund?.amount_cents ?? null,
            reason: refund?.reason ?? null,
          },
          ip: clientIp(req),
          money: true,
          telegramText:
            refund?.skipped
              ? `💶⏭️ Refund vahele jäetud ${returnId}: ${refund?.reason ?? "?"} — ${session.email}`
              : `💶 Refund käivitatud ${returnId}: ${refund?.status ?? "?"}${refund?.already_done ? " (juba tehtud)" : ""}, €${((refund?.amount_cents ?? 0) / 100).toFixed(2)} — ${session.email}`,
        })
      } catch (e) {
        // Refund kukkus → review ON salvestatud, aga hüvitist EI tehtud. FAIL-LOUD, mitte-blokeeriv.
        const msg = e instanceof Error ? e.message : String(e)
        await logAction({
          session,
          channel: "api",
          action: "return.refund",
          entityType: "return",
          entityId: returnId,
          detail: { order_id: body.order_id ?? null, error: msg.slice(0, 200) },
          ip: clientIp(req),
          money: true,
          telegramText: `💶❌ Refund KUKKUS ${returnId}: ${msg.slice(0, 160)} — ${session.email}`,
        })
        refund = { ok: false, error: msg }
      }
    }

    // Samm 3 (keeldumine): "ei vasta"=false → keeldumiskiri kliendile, EI kreeditarvet/refund'i.
    let rejection: any = null
    if (body.matches === false) {
      try {
        rejection = await medusaAdminFetch<{ ok: boolean; rejected?: boolean; email_sent?: boolean; reason?: string; credit_note_number?: string; message?: string }>(
          "/admin/xl-return-reject",
          {
            method: "POST",
            body: {
              return_id: returnId,
              order_id: body.order_id ?? null,
              note: body.note ?? null,
            },
          }
        )
        await logAction({
          session,
          channel: "api",
          action: "return.reject",
          entityType: "return",
          entityId: returnId,
          detail: {
            order_id: body.order_id ?? null,
            email_sent: rejection?.email_sent ?? null,
            reason: rejection?.reason ?? null,
          },
          ip: clientIp(req),
          telegramText:
            rejection?.ok === false
              ? `↩️⚠️ Tagastuse keeldumine EI õnnestunud ${returnId}: ${rejection?.reason ?? rejection?.message ?? "?"} — ${session.email}`
              : `↩️ Tagastusest keeldutud ${returnId}: keeldumiskiri ${rejection?.email_sent ? "saadetud" : "EI saadetud"} kliendile — ${session.email}`,
        })
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        await logAction({
          session,
          channel: "api",
          action: "return.reject",
          entityType: "return",
          entityId: returnId,
          detail: { order_id: body.order_id ?? null, error: msg.slice(0, 200) },
          ip: clientIp(req),
          telegramText: `↩️❌ Tagastuse keeldumine KUKKUS ${returnId}: ${msg.slice(0, 160)} — ${session.email}`,
        })
        rejection = { ok: false, error: msg }
      }
    }

    return NextResponse.json({ ...result, refund, rejection })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "review failed" }, { status: 502 })
  }
}
