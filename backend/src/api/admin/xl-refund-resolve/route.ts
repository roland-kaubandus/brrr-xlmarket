/**
 * /admin/xl-refund-resolve — EBAÕNNESTUNUD tagastusmakse KÄSITSI-LAHENDUS (Tarmo 2026-12-26).
 *
 * Kui Montonio-refund status='failed', admin saab märkida raha KÄSITSI tagastatuks
 * (pangaülekanne) → status='confirmed' (manual) + tegevuslogi + KONTROLL roheliseks.
 * MITTE kustutamine (HARD RULE: ajalugu säilib): algne error jääb, manual_resolution
 * blokk lisatakse montonio_response jsonb'sse (merge, mitte ülekirjutus).
 *
 * POST { refund_id, transfer_date (YYYY-MM-DD), note?, actor_email?, actor_role? }
 *   → UPDATE montonio_refund failed→confirmed (atomic) + INSERT xl_admin_action_log
 *     (action='refund.manual_resolve') + Telegram (raha = nähtavus, HARD RULE #6).
 *
 * POST { undo:true, log_id, actor_email?, actor_role? }
 *   → tagasi failed, log-rida undone_at/undone_by (append-only undo, HARD RULE #6).
 *
 * Auth: teenuskonto (actor_id). Actor tuleb kutsujalt (storefront-proxy session.email);
 *   Claude Code test = claude-code-test@xlmarket.ee (HARD RULE #8 — EI inimese identiteet).
 *
 * MÄRKUS stack-lock (HARD RULE #9): see on käivitatav admin-API-route (lühike üksik-UPDATE
 *   inimese-klõpsust), SAMA riski-profiil kui olemas xl-return-refund route — need EI võta
 *   host-stack-lukku (lukufail /opt/eumotors-tasks/locks ei ole konteineris saadaval).
 *   Stack-lukk on host-batch-skriptidele (pipeline/neighbor); API-route jääb peer-konventsiooni.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { notifyTelegram } from "../../../lib/telegram.js"

function makeClient(): Client {
  if (process.env.DATABASE_URL) return new Client({ connectionString: process.env.DATABASE_URL })
  return new Client({
    host: process.env.PGHOST || "localhost",
    port: Number(process.env.PGPORT) || 5435,
    user: process.env.PGUSER || "xlmarket",
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || "xlmarket",
  })
}

function plainEur(c: number): string {
  return `${(c / 100).toFixed(2)} €`
}

/** GET ?order_id=... → ebaõnnestunud (failed) tagastusmaksed selle tellimuse jaoks (Lahenda-nupu jaoks). */
export async function GET(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const orderId = String((req.query as Record<string, string | undefined>).order_id ?? "").trim()
  if (!orderId) {
    res.status(400).json({ ok: false, error: "order_id required" })
    return
  }
  const pg = makeClient()
  try {
    await pg.connect()
    const rows = await pg.query<{ id: string; display_id: number | null; amount_cents: string; created_at: string }>(
      `SELECT mr.idempotency_key AS id, o.display_id, mr.amount_cents, mr.created_at
         FROM montonio_refund mr
         LEFT JOIN "order" o ON o.id = mr.order_id
        WHERE mr.order_id = $1 AND mr.status = 'failed'
        ORDER BY mr.created_at`,
      [orderId]
    )
    res.status(200).json({
      ok: true,
      failed: rows.rows.map((r) => ({
        id: String(r.id),
        displayId: r.display_id != null ? Number(r.display_id) : null,
        amountCents: Math.round(Number(r.amount_cents) || 0),
        createdAt: new Date(r.created_at).toISOString(),
      })),
    })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "read failed" })
  } finally {
    await pg.end()
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const b = (req.body || {}) as {
    refund_id?: string
    transfer_date?: string
    note?: string
    undo?: boolean
    log_id?: number | string
    actor_email?: string
    actor_role?: string
  }
  const actorEmail = b.actor_email ? String(b.actor_email).slice(0, 320) : "(tundmatu)"
  const actorRole = b.actor_role ? String(b.actor_role).slice(0, 32) : null
  const isUndo = b.undo === true

  const pg = makeClient()
  try {
    await pg.connect()

    if (isUndo) {
      const logId = Number(b.log_id)
      if (!Number.isFinite(logId)) {
        res.status(400).json({ ok: false, error: "log_id required" })
        return
      }
      await pg.query("BEGIN")
      const logRow = await pg.query<{ entity_id: string; detail: any; undone_at: string | null }>(
        `SELECT entity_id, detail, undone_at FROM xl_admin_action_log
          WHERE id = $1 AND action = 'refund.manual_resolve' FOR UPDATE`,
        [logId]
      )
      const lr = logRow.rows[0]
      if (!lr) {
        await pg.query("ROLLBACK")
        res.status(404).json({ ok: false, error: "tegevuslogi rida puudub" })
        return
      }
      if (lr.undone_at) {
        await pg.query("ROLLBACK")
        res.status(409).json({ ok: false, error: "juba tagasi võetud" })
        return
      }
      // Refund tagasi 'failed' (ajalugu säilib: manual_resolution.reverted=true).
      await pg.query(
        `UPDATE montonio_refund
            SET status = 'failed', confirmed_at = NULL,
                montonio_response = COALESCE(montonio_response,'{}'::jsonb)
                  || jsonb_build_object('manual_resolution',
                       COALESCE(montonio_response->'manual_resolution','{}'::jsonb)
                         || jsonb_build_object('reverted', true, 'reverted_at', now()::text, 'reverted_by', $2::text)),
                updated_at = now()
          WHERE idempotency_key = $1`,
        [lr.entity_id, actorEmail]
      )
      await pg.query(
        `UPDATE xl_admin_action_log SET undone_at = now(), undone_by = $2 WHERE id = $1`,
        [logId, actorEmail]
      )
      await pg.query("COMMIT")
      await notifyTelegram(
        `↩️💶 XL Admin: tagastusmakse käsitsi-lahendus VÕETUD TAGASI — refund ${lr.entity_id} → failed (${actorEmail})`
      ).catch(() => {})
      res.status(200).json({ ok: true, undone: true, refund_id: lr.entity_id })
      return
    }

    // ── LAHENDA (resolve) ──
    const refundId = String(b.refund_id ?? "").trim()
    if (!refundId) {
      res.status(400).json({ ok: false, error: "refund_id required" })
      return
    }
    const transferDate = String(b.transfer_date ?? "").trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(transferDate)) {
      res.status(400).json({ ok: false, error: "transfer_date peab olema YYYY-MM-DD" })
      return
    }
    const note = b.note ? String(b.note).slice(0, 1000) : ""

    await pg.query("BEGIN")
    const cur = await pg.query<{ status: string; amount_cents: string; order_id: string | null }>(
      `SELECT status, amount_cents, order_id FROM montonio_refund WHERE idempotency_key = $1 FOR UPDATE`,
      [refundId]
    )
    const c = cur.rows[0]
    if (!c) {
      await pg.query("ROLLBACK")
      res.status(404).json({ ok: false, error: "refund puudub" })
      return
    }
    if (c.status !== "failed") {
      await pg.query("ROLLBACK")
      res.status(409).json({ ok: false, error: `ainult ebaõnnestunud (failed) makset saab käsitsi lahendada (praegu: ${c.status})` })
      return
    }
    const amountCents = Math.round(Number(c.amount_cents) || 0)

    // failed → confirmed (manual). Algne error + response SÄILIVAD; manual_resolution merge.
    await pg.query(
      `UPDATE montonio_refund
          SET status = 'confirmed', confirmed_at = now(),
              montonio_response = COALESCE(montonio_response,'{}'::jsonb)
                || jsonb_build_object('manual_resolution', jsonb_build_object(
                     'resolved', true, 'method', 'bank_transfer',
                     'transfer_date', $2::text, 'note', $3::text,
                     'resolved_by', $4::text, 'resolved_at', now()::text,
                     'prev_status', 'failed')),
              updated_at = now()
        WHERE idempotency_key = $1`,
      [refundId, transferDate, note, actorEmail]
    )
    const logIns = await pg.query<{ id: string }>(
      `INSERT INTO xl_admin_action_log
         (actor_email, actor_role, channel, action, entity_type, entity_id, detail)
       VALUES ($1,$2,'api','refund.manual_resolve','montonio_refund',$3,$4::jsonb)
       RETURNING id`,
      [
        actorEmail,
        actorRole,
        refundId,
        JSON.stringify({
          order_id: c.order_id,
          amount_cents: amountCents,
          method: "bank_transfer",
          transfer_date: transferDate,
          note,
          prev_status: "failed",
        }),
      ]
    )
    await pg.query("COMMIT")

    const logId = Number(logIns.rows[0]?.id)
    await notifyTelegram(
      `💶✅ XL Admin: tagastusmakse LAHENDATUD käsitsi (pangaülekanne) — ${plainEur(amountCents)} ` +
        `· refund ${refundId}${c.order_id ? ` · tellimus ${c.order_id}` : ""} · ülekanne ${transferDate} · ${actorEmail}` +
        (note ? ` · märkus: ${note.slice(0, 120)}` : "")
    ).catch(() => {})

    res.status(200).json({ ok: true, resolved: true, refund_id: refundId, log_id: logId })
  } catch (e) {
    try {
      await pg.query("ROLLBACK")
    } catch {
      /* ignore */
    }
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "resolve failed" })
  } finally {
    await pg.end()
  }
}
