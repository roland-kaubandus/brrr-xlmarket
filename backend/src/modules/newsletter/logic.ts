// Uudiskirja-nõusolekute PUHAS loogika (DB-vaba, deterministlik) — SSoT.
// .ts: medusa build kompileerib normaalselt; testitav otse `node` type-stripping'uga
// (scripts/newsletter-logic.test.mjs impordib logic.ts). Vt [[uudiskiri-nousolek-plaan]].

import crypto from "node:crypto"

// Nõusoleku-teksti versioon — GDPR-tõend: MIS tekstiga klient nõustus.
// ⚠️ TÕSTA, kui privaatsuspoliitika otseturunduse punkt MATERIAALSELT muutub
// (uus versioon = uued nõusolekud viitavad uuele tekstile; vanad jäävad oma versioonile).
export const CONSENT_TEXT_VERSION = "2026-12-08"

// Lubatud allikad (SSoT). header/footer = avaliku vormi variandid (sama SSoT-komponent);
// checkout = kassa-linnuke; account = konto-eelistus (tulevane).
export const CONSENT_SOURCES = ["header", "footer", "checkout", "account"] as const
// Avaliku jaluse/päise-vormi lubatud allikad (klient saadab body.source — serveri-poolt valideeritud;
// checkout/account on serveri-poolt seatavad, EI tule avalikust vormist).
export const PUBLIC_FORM_SOURCES = ["header", "footer"] as const
// Lubatud staatused.
export const CONSENT_STATUSES = ["pending", "confirmed", "unsubscribed"] as const

// Kas single opt-in subscribe peaks saatma TERVITUSKIRJA? (SSoT, HARD RULE #5 — puhas, testitav.)
// Tervituskiri läheb: uuele (prior puudub) + pending + TAASAKTIVEERITUD (varem loobunud).
// EI lähe AINULT juba-AKTIIVSELE tellijale (status=confirmed JA pole loobunud) — väldib korduvat
// spämmi + spam-vektorit (keegi ei saa võõra aadressiga korduvaid kirju vorpida).
// Tarmo 2026-12-08 parandus: varem oli ekslikult "prior.status===confirmed → skip", mis jättis
// taasaktiveerujalt (varem loobunud, nüüd uuesti confirmed) tervituskirja saatmata.
export function shouldSendWelcome(
  prior: { status?: string | null; unsubscribed_at?: string | null } | null | undefined
): boolean {
  if (!prior) return true // uus tellija
  const alreadyActive = prior.status === "confirmed" && !prior.unsubscribed_at
  return !alreadyActive
}

// E-posti normaliseerimine SSoT-kujule: trim + lowercase. Unikaalsus-võti DB-s on lower(email).
export function normalizeEmail(email: unknown): string {
  return String(email == null ? "" : email).trim().toLowerCase()
}

// Email-valideerimine — sama muster mis storefront/lib/validation.ts (SSoT-kooskõla).
export function isValidEmail(email: unknown): email is string {
  const e = typeof email === "string" ? email : ""
  return e.length > 0 && e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)
}

// Locale normaliseerimine (ainult 2-täheline; vaikimisi et). Kaitseb prügi eest.
export function normalizeLocale(locale: unknown): string {
  const l = String(locale == null ? "" : locale).trim().toLowerCase()
  return /^[a-z]{2}$/.test(l) ? l : "et"
}

// URL-ohutu juhu-token (ühe-kliki loobumine). 32 baiti = ~43 märki base64url.
export function genToken(): string {
  return crypto.randomBytes(32).toString("base64url")
}

// ID (reale). Eraldi tokenitest — pgcrypto pole garanteeritud, genereerime JS-is.
export function genId(): string {
  return "nlc_" + crypto.randomBytes(16).toString("hex")
}

// IP normaliseerimine x-forwarded-for päisest: esimene aadress (klient), trim, pikkuse-cap.
export function normalizeIp(xff?: string | null, fallback?: string | null): string | null {
  const raw = (xff || fallback || "").toString()
  const first = raw.split(",")[0].trim()
  return first.slice(0, 64) || null
}

// User-Agent cap (ei salvesta lõputut stringi).
export function normalizeUa(ua?: string | null): string | null {
  const s = (ua || "").toString().trim()
  return s ? s.slice(0, 512) : null
}

// Honeypot: peidetud vorm-väli, mille näeb AINULT bot (CSS-peidetud, tab-index -1). Inimene jätab
// tühjaks, bot täidab automaatselt. Täidetud → bot. HARD RULE #6: bot → vaikne no-op, MITTE viga.
export function isHoneypotFilled(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0
}

// Lihtne mälusisene libisev-akna rate-limiter (per-võti, nt per-IP). Deterministlik:
// `now` on injekteeritav (test). ESIMENE kaitse jaluse-vormile (koos honeypot'iga) — üks protsess,
// MITTE klaster-jagatud; tõsisem/hajus kaitse = edge/CDN. Mälu puhastub laisalt (ei kasva lõputult).
export class SlidingWindowRateLimiter {
  private hits = new Map<string, number[]>()
  private readonly max: number
  private readonly windowMs: number
  constructor(max: number, windowMs: number) {
    this.max = max
    this.windowMs = windowMs
  }
  // true = LUBATUD (alla limiidi akna sees), false = üle limiidi (blokeeri).
  check(key: string, now: number = Date.now()): boolean {
    const k = String(key || "")
    const cutoff = now - this.windowMs
    const arr = (this.hits.get(k) || []).filter((t) => t > cutoff)
    if (arr.length >= this.max) {
      this.hits.set(k, arr)
      return false
    }
    arr.push(now)
    this.hits.set(k, arr)
    // Laisk puhastus: map liiga suur → viska minema aknast väljunud võtmed.
    if (this.hits.size > 5000) {
      for (const [kk, v] of this.hits) {
        if (v.every((t) => t <= cutoff)) this.hits.delete(kk)
      }
    }
    return true
  }
}

/**
 * Ostu-pehme-nõusoleku (osa A, ESS §103¹) otsus — PUHAS, DB-vaba, et testitav.
 * Record AINULT kui: kogumis-lipp sees JA e-post olemas JA klient EI märkinud opt-out-kasti.
 *
 * KEELDUDE-NIMEKIRI (parandus #1a): "varem loobunu → EI lisata uuesti" on LISAKS jõustatud
 * DB-tasandil (recordPurchaseConsent: ON CONFLICT (lower(email)) DO UPDATE ... WHERE
 * newsletter_consent.status <> 'unsubscribed' → loobunul tagastab null, ei muuda staatust).
 * See predikaat katab kolm ÜLEMIST väravat; unsubscribed-suppression on SQL-is (atomaarne).
 */
export function shouldRecordPurchaseConsent(input: {
  collectionEnabled: boolean
  email: string
  optedOut: boolean
}): boolean {
  return input.collectionEnabled && !!input.email && !input.optedOut
}

/**
 * Ostukorvi meeldetuletuse (osa B) saatmis-otsus — PUHAS. Saadab AINULT kui kogumis-lipp sees
 * JA e-post EI ole keeldude-nimekirjas (parandus #1b: loobunu → meeldetuletust EI saadeta).
 * `unsubscribed` tuleb db.isUnsubscribed(email)-ist (job kutsub seda enne saatmist).
 */
export function shouldSendCartReminder(input: {
  collectionEnabled: boolean
  unsubscribed: boolean
}): boolean {
  return input.collectionEnabled && !input.unsubscribed
}

/**
 * Ostukorvi-meeldetuletuse viivitused MINUTITES — env-konfigureeritav (SSoT, PUHAS, testitav).
 * `CART_REMINDER_DELAYS_MIN="30,1440"` → [30, 1440]:
 *   - [0] = 1. meeldetuletus: viivitus korvi LOOMISEST (vaikimisi 30 min).
 *   - [1] = 2. meeldetuletus: viivitus 1. MEELDETULETUSEST (vaikimisi 1440 min = 24h).
 * 1. viivitus 30 min (mitte 60): Tarmo soov — kiirem, aga mitte 5 min, sest Montonio makse
 * võib kesta 5–10 min (ei saadeta meeldetuletust, kui klient alles maksab).
 * Test-režiim (k33g, ajutine): "5,10" → test ~15 min-ga läbi; siis TAGASI vaikimisi.
 * Robustsus: puudu/tühi/mitte-täpselt-2-väärtust/mittepositiivne/mitte-täisarv → KOGU komplekt
 * langeb vaikimisi peale (fail-safe: vigane env EI tee meeldetuletusi agressiivsemaks ega katki).
 */
export const DEFAULT_REMINDER_DELAYS_MIN: readonly [number, number] = [30, 1440]

export function parseReminderDelaysMin(raw?: string | null): [number, number] {
  const fallback: [number, number] = [
    DEFAULT_REMINDER_DELAYS_MIN[0],
    DEFAULT_REMINDER_DELAYS_MIN[1],
  ]
  if (typeof raw !== "string" || raw.trim() === "") return fallback
  const parts = raw.split(",").map((s) => s.trim())
  if (parts.length !== 2) return fallback
  const nums = parts.map((s) => Number(s))
  for (const n of nums) {
    if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) return fallback
  }
  return [nums[0], nums[1]]
}

// RFC 2369 + RFC 8058 List-Unsubscribe päised. Kasutatakse turunduskirjades (kui/kui neid saadetakse).
// unsubUrl = üks-kliki HTTPS-link (POST One-Click); mailtoAddr = valikuline mailto-fallback.
export function buildListUnsubscribeHeaders(
  unsubUrl?: string | null,
  mailtoAddr?: string | null
): Record<string, string> {
  if (!unsubUrl) return {}
  const parts: string[] = []
  if (mailtoAddr) parts.push(`<mailto:${mailtoAddr}?subject=unsubscribe>`)
  parts.push(`<${unsubUrl}>`)
  return {
    "List-Unsubscribe": parts.join(", "),
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  }
}

// ── E-posti värav (PUHAS otsus, SSoT) ──────────────────────────────────────
// email.ts#emailGate delegeerib siia → testitav ilma SMTP/env-ita. Järjekord KRIITILINE:
//   1) disabled (kill-switch) blokib KÕIK, ka allowlisti — esimene, sest eksimise hind ODAV.
//   2) allowlist mittetühi → AINULT allowlist (täpne staging-värav), muu blokeeritud.
//   3) prod (allowlist tühi, kill-switch maas) → saada.
// `reason`: email-disabled | allowlist-pass | allowlist-block | send.
export interface EmailGateDecision {
  allow: boolean
  reason: "email-disabled" | "allowlist-pass" | "allowlist-block" | "send"
}
export function evaluateEmailGate(opts: {
  to: string
  disabled: boolean
  allowlist: string[]
}): EmailGateDecision {
  const addr = (opts.to || "").trim().toLowerCase()
  if (opts.disabled) {
    return { allow: false, reason: "email-disabled" }
  }
  if (opts.allowlist.length > 0) {
    return opts.allowlist.includes(addr)
      ? { allow: true, reason: "allowlist-pass" }
      : { allow: false, reason: "allowlist-block" }
  }
  return { allow: true, reason: "send" }
}
