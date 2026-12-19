import "server-only"
import { medusaAdminFetch } from "./medusa-admin"
import { notifyTelegram } from "./telegram"
import type { AdminSession } from "./admin-session"

/**
 * logAction — XL Admini tegevuste-logi SSoT (B.5, HARD RULE #5: üks funktsioon, kõik kutsujad).
 *
 * KÕIK XL Admini mutatsioonid (kasutaja-haldus, tagastus, refund, väljastus, hädaabi-login)
 * kutsuvad SEDA → kirjutab xl_admin_action_log'i backend-proxy kaudu (teenuskonto-token).
 *
 * RAHA-tegevus (money=true) VÕI kanal 'emergency-env' → LISAKS Telegram (HARD RULE #6/#8:
 * nähtavus + undo asendab eel-kinnituse; raha-refund eriti nähtav).
 *
 * FAIL-SAFE: logimine EI tohi katkestada äri-tegevust (nt refund läks läbi, aga log kukkus).
 * Viga → console.error + Telegram-hoiatus, AGA ei viska. Nähtavus säilib, tegevus ei blokeeru.
 * detail EI tohi sisaldada saladusi (HARD RULE #11).
 */

export interface LogActionInput {
  session?: AdminSession | null
  actorEmail?: string
  actorRole?: string | null
  channel?: string
  action: string
  entityType?: string
  entityId?: string
  detail?: Record<string, unknown>
  ip?: string | null
  /** true → LISAKS Telegram (raha-refund jms). */
  money?: boolean
  /** true → LISAKS Telegram (turvatundlik, nt kutse/aktiveerimine — admin-ligipääsu muutus). */
  telegram?: boolean
  /** Telegram-teate tekst (vaikimisi genereeritakse action+detail põhjal). */
  telegramText?: string
}

export async function logAction(input: LogActionInput): Promise<{ ok: boolean; id?: number }> {
  const actorEmail = input.actorEmail ?? input.session?.email ?? "(tundmatu)"
  const actorRole = input.actorRole ?? input.session?.role ?? null
  const channel = input.channel ?? input.session?.channel ?? "ui"

  try {
    const r = await medusaAdminFetch<{ ok: boolean; id?: number }>("/admin/xl-action-log", {
      method: "POST",
      body: {
        actor_email: actorEmail,
        actor_role: actorRole,
        channel,
        action: input.action,
        entity_type: input.entityType,
        entity_id: input.entityId,
        detail: input.detail ?? {},
        ip: input.ip ?? undefined,
      },
    })
    // Nähtavus: raha VÕI hädaabi-login VÕI turvatundlik (kutse/aktiveerimine) → Telegram.
    if (input.money || input.telegram || channel === "emergency-env") {
      const txt =
        input.telegramText ??
        `🔔 XL Admin: ${input.action} — ${actorEmail} (${actorRole ?? "?"}, ${channel})` +
          (input.entityId ? ` · ${input.entityType}:${input.entityId}` : "")
      await notifyTelegram(txt).catch(() => {})
    }
    return r
  } catch (e) {
    // FAIL-LOUD aga mitte-blokeeriv: tegevus toimus, log kukkus → nähtav hoiatus.
    const msg = e instanceof Error ? e.message : String(e)
    console.error(`[XL-ACTION-LOG] logimine KUKKUS (tegevus ${input.action}, ${actorEmail}): ${msg}`)
    await notifyTelegram(
      `🧾❌ XL Admin tegevuste-logi KUKKUS: ${input.action} — ${actorEmail} (${msg.slice(0, 160)})`
    ).catch(() => {})
    return { ok: false }
  }
}
