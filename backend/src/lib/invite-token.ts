/**
 * invite-token — XL Admini kutse / parooli-taastuse ühekordse tokeni SSoT (B.5, 2026-12-19).
 *
 * MIKS (HARD RULE #8): Claude Code / admin EI sea inimese parooli. Admin genereerib
 *   ühekordse tokeni → inimene seab ise parooli lingilt. Sama mehhanism = parooli-taastus.
 *
 * TURVALISUS (HARD RULE #11): DB-sse salvestatakse AINULT sha256-räsi (hashToken).
 *   Token-väärtus nähakse ÜHE korra (loomis-vastuses), läheb lingi sisse, EI logita kunagi.
 *   32-baidine juhuslik token (base64url) → ei ole brute-force'itav.
 */

import { randomBytes, createHash } from "crypto"

export type InvitePurpose = "invite" | "reset"

/** Kutse kehtivus (ms). Uus kasutaja = 7 päeva; unustatud parool = 1 tund (lühem = turvalisem). */
export function inviteTtlMs(purpose: InvitePurpose): number {
  return purpose === "reset" ? 60 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000
}

/** Genereerib tokeni + selle räsi. Token läheb kasutajale (link), räsi DB-sse. */
export function generateInviteToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url") // ~43 märki, URL-ohutu
  return { token, hash: hashToken(token) }
}

/** Tokeni → sha256 hex-räsi (DB-otsinguks). Deterministlik. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex")
}
