import { Client } from "pg"
import {
  CONSENT_TEXT_VERSION,
  normalizeEmail,
  normalizeLocale,
  normalizeIp,
  normalizeUa,
  genToken,
  genId,
} from "./logic"

// Iseseisev pg-klient (sama DATABASE_URL SSoT mis cms/db.ts). Tahtlikult EI impordi cms/db'st,
// et moodul oleks sõltumatu + strip-types-testitav. Vt cms/db.ts kommentaari DATABASE_URL kohta.
export function makePgClient(): Client {
  if (process.env.DATABASE_URL) {
    return new Client({ connectionString: process.env.DATABASE_URL })
  }
  return new Client({
    host: process.env.PGHOST || "localhost",
    port: Number(process.env.PGPORT) || 5435,
    user: process.env.PGUSER || "xlmarket",
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || "xlmarket",
  })
}

export interface NewsletterConsent {
  id: string
  email: string
  locale: string
  source: string
  status: string
  consent_text_version: string
  consent_ip: string | null
  consent_user_agent: string | null
  customer_id: string | null
  confirm_token: string | null
  unsubscribe_token: string
  created_at: string
  confirmed_at: string | null
  unsubscribed_at: string | null
  updated_at: string
}

// Valikuline injekteeritud klient (transaktsioon-test). Puudumisel avab/sulgeb oma kliendi.
async function withClient<T>(
  client: Client | undefined,
  fn: (c: Client) => Promise<T>
): Promise<T> {
  if (client) return fn(client)
  const c = makePgClient()
  await c.connect()
  try {
    return await fn(c)
  } finally {
    await c.end()
  }
}

export interface CheckoutConsentInput {
  email: string
  locale?: string
  customerId?: string | null
  xff?: string | null // x-forwarded-for päis
  ip?: string | null // otse-IP fallback
  userAgent?: string | null
}

// Confirmed single opt-in allikas. "checkout" = kassa-linnuke; "footer" = jaluse vorm (GO #2 single
// opt-in, 2026-12-08: double opt-in asendatud); "purchase"/"account" = tulevased (vt CONSENT_SOURCES).
export type ConfirmedConsentSource = "checkout" | "footer" | "header" | "purchase" | "account"

export interface ConfirmedConsentInput extends CheckoutConsentInput {
  source: ConfirmedConsentSource
}

// SSoT (HARD RULE #5 — üks transform, mitu kutsujat): salvesta single opt-in nõusolek KOHE
// confirmed'ina (selgesõnaline tegevus = nõusolek). Idempotentne email-il (lower): kui rida olemas
// → uuendab (re-subscribe tühistab varasema unsubscribe'i, uuendab versiooni/IP/UA/locale/source).
// Säilitab loomise-aja + unsubscribe_token'i + esimese confirmed_at'i.
// Kutsujad: recordCheckoutConsent (kassa), jaluse subscribe-rada (footer).
export async function recordConfirmedConsent(
  input: ConfirmedConsentInput,
  client?: Client
): Promise<NewsletterConsent> {
  const email = normalizeEmail(input.email)
  const locale = normalizeLocale(input.locale)
  const ip = normalizeIp(input.xff ?? undefined, input.ip ?? undefined)
  const ua = normalizeUa(input.userAgent ?? undefined)
  const customerId = input.customerId ? String(input.customerId).slice(0, 200) : null
  const source = input.source

  return withClient(client, async (c) => {
    const r = await c.query<NewsletterConsent>(
      `INSERT INTO newsletter_consent
         (id, email, locale, source, status, consent_text_version,
          consent_ip, consent_user_agent, customer_id, unsubscribe_token, confirmed_at)
       VALUES ($1, $2, $3, $9, 'confirmed', $4, $5, $6, $7, $8, now())
       ON CONFLICT (lower(email)) DO UPDATE SET
         status = 'confirmed',
         source = EXCLUDED.source,
         locale = EXCLUDED.locale,
         consent_text_version = EXCLUDED.consent_text_version,
         consent_ip = COALESCE(EXCLUDED.consent_ip, newsletter_consent.consent_ip),
         consent_user_agent = COALESCE(EXCLUDED.consent_user_agent, newsletter_consent.consent_user_agent),
         customer_id = COALESCE(EXCLUDED.customer_id, newsletter_consent.customer_id),
         confirmed_at = COALESCE(newsletter_consent.confirmed_at, now()),
         unsubscribed_at = NULL,
         updated_at = now()
       RETURNING *`,
      [genId(), email, locale, CONSENT_TEXT_VERSION, ip, ua, customerId, genToken(), source]
    )
    return r.rows[0]
  })
}

// KASSA nõusolek: single opt-in — õhuke ümbris recordConfirmedConsent'i peal (source='checkout').
// Käitumine muutumatu (GO #1 LIVE). Vt recordConfirmedConsent.
export async function recordCheckoutConsent(
  input: CheckoutConsentInput,
  client?: Client
): Promise<NewsletterConsent> {
  return recordConfirmedConsent({ ...input, source: "checkout" }, client)
}

// JALUS double opt-in: loob/uuendab PENDING rea + confirm_token'i (kinnituskiri saadetakse eraldi).
// Idempotentne: korduv subscribe uuendab tokenit + versiooni, EI loo duplikaati.
export async function createPendingConsent(
  input: { email: string; locale?: string; xff?: string | null; ip?: string | null; userAgent?: string | null },
  client?: Client
): Promise<NewsletterConsent> {
  const email = normalizeEmail(input.email)
  const locale = normalizeLocale(input.locale)
  const ip = normalizeIp(input.xff ?? undefined, input.ip ?? undefined)
  const ua = normalizeUa(input.userAgent ?? undefined)

  return withClient(client, async (c) => {
    const r = await c.query<NewsletterConsent>(
      `INSERT INTO newsletter_consent
         (id, email, locale, source, status, consent_text_version,
          consent_ip, consent_user_agent, confirm_token, unsubscribe_token)
       VALUES ($1, $2, $3, 'footer', 'pending', $4, $5, $6, $7, $8)
       ON CONFLICT (lower(email)) DO UPDATE SET
         locale = EXCLUDED.locale,
         consent_text_version = EXCLUDED.consent_text_version,
         consent_ip = COALESCE(EXCLUDED.consent_ip, newsletter_consent.consent_ip),
         consent_user_agent = COALESCE(EXCLUDED.consent_user_agent, newsletter_consent.consent_user_agent),
         -- juba kinnitatu jääb kinnitatuks; ainult pending/unsubscribed saab uue confirm-tokeni
         confirm_token = CASE WHEN newsletter_consent.status = 'confirmed'
                              THEN newsletter_consent.confirm_token
                              ELSE EXCLUDED.confirm_token END,
         updated_at = now()
       RETURNING *`,
      [genId(), email, locale, CONSENT_TEXT_VERSION, ip, ua, genToken(), genToken()]
    )
    return r.rows[0]
  })
}

// Double opt-in kinnitus: pending → confirmed (confirm_token'i järgi). Idempotentne, tagastab rea või null.
export async function confirmByToken(token: string, client?: Client): Promise<NewsletterConsent | null> {
  const t = String(token || "")
  if (!t) return null
  return withClient(client, async (c) => {
    const r = await c.query<NewsletterConsent>(
      `UPDATE newsletter_consent
         SET status = 'confirmed',
             confirmed_at = COALESCE(confirmed_at, now()),
             unsubscribed_at = NULL,
             confirm_token = NULL,
             updated_at = now()
       WHERE confirm_token = $1
       RETURNING *`,
      [t]
    )
    return r.rows[0] ?? null
  })
}

// Ühe-kliki loobumine: → unsubscribed (unsubscribe_token'i järgi). Idempotentne, tagastab rea või null.
export async function unsubscribeByToken(token: string, client?: Client): Promise<NewsletterConsent | null> {
  const t = String(token || "")
  if (!t) return null
  return withClient(client, async (c) => {
    const r = await c.query<NewsletterConsent>(
      `UPDATE newsletter_consent
         SET status = 'unsubscribed',
             unsubscribed_at = COALESCE(unsubscribed_at, now()),
             updated_at = now()
       WHERE unsubscribe_token = $1
       RETURNING *`,
      [t]
    )
    return r.rows[0] ?? null
  })
}

export async function findByEmail(email: string, client?: Client): Promise<NewsletterConsent | null> {
  const e = normalizeEmail(email)
  return withClient(client, async (c) => {
    const r = await c.query<NewsletterConsent>(
      `SELECT * FROM newsletter_consent WHERE lower(email) = $1`,
      [e]
    )
    return r.rows[0] ?? null
  })
}

// KEELDUDE-NIMEKIRI (Tarmo 2026-12-08, Pakett 2 parandus #1): kas aadress on loobunud?
// true → NEITHER ost-nõusolekut lisata (soft opt-in vahele) NOR korvi-meeldetuletust saata.
// SSoT suppression-kontroll — kutsuvad recordPurchaseConsent (DB-tasand) + korvi-job (enne saatmist).
export async function isUnsubscribed(email: string, client?: Client): Promise<boolean> {
  const row = await findByEmail(email, client)
  return row?.status === "unsubscribed"
}

// OSTJA soft opt-in (ESS §103¹ õigustatud huvi; Pakett 2 osa A). Tellimus lõpule viidud + ostja EI
// märkinud "ei soovi pakkumisi" → lisa confirmed nõusolek source='purchase'. Kutsub order-placed.ts.
//
// ⚠️ ERINEB recordConfirmedConsent'ist (parandus #1a): KEELDUDE-NIMEKIRI on JÕUSTATUD DB-tasandil —
// kui aadress on juba 'unsubscribed', tingimuslik ON CONFLICT ... WHERE status <> 'unsubscribed'
// EI uuenda rida (RETURNING tühi) → ost EI taasliitu loobunut. Tagastab null = vahele jäetud.
// Olemas-aktiivset (footer/header) EI kirjuta üle (säilitab esialgse allika/staatuse) — ainult
// customer_id täiendus. Uus aadress → INSERT confirmed, source='purchase'.
export async function recordPurchaseConsent(
  input: CheckoutConsentInput,
  client?: Client
): Promise<NewsletterConsent | null> {
  const email = normalizeEmail(input.email)
  const locale = normalizeLocale(input.locale)
  const ip = normalizeIp(input.xff ?? undefined, input.ip ?? undefined)
  const ua = normalizeUa(input.userAgent ?? undefined)
  const customerId = input.customerId ? String(input.customerId).slice(0, 200) : null

  return withClient(client, async (c) => {
    const r = await c.query<NewsletterConsent>(
      `INSERT INTO newsletter_consent
         (id, email, locale, source, status, consent_text_version,
          consent_ip, consent_user_agent, customer_id, unsubscribe_token, confirmed_at)
       VALUES ($1, $2, $3, 'purchase', 'confirmed', $4, $5, $6, $7, $8, now())
       ON CONFLICT (lower(email)) DO UPDATE SET
         customer_id = COALESCE(EXCLUDED.customer_id, newsletter_consent.customer_id),
         updated_at = now()
       WHERE newsletter_consent.status <> 'unsubscribed'
       RETURNING *`,
      [genId(), email, locale, CONSENT_TEXT_VERSION, ip, ua, customerId, genToken()]
    )
    return r.rows[0] ?? null
  })
}

// ───────────────────────────────────────────────────────────────────────────
// POOLELI JÄETUD KORVI MEELDETULETUS (Pakett 2 osa B; õigustatud huvi, ESS §103¹).
// Aadress kassas sisestatud + tellimus pooleli → meeldetuletus 1h pärast, teine 24h pärast (max 2).
// Tellimus lõpule → completed (ei saadeta). Loobunu (newsletter) → stopped (parandus #1b).
// ───────────────────────────────────────────────────────────────────────────

export interface AbandonedCart {
  id: string
  cart_id: string
  email: string
  locale: string
  status: string // active | completed | stopped
  reminder_count: number
  last_reminder_at: string | null
  completed_at: string | null
  unsubscribe_token: string
  created_at: string
  updated_at: string
}

// Kassas e-post sisestatud → loo/uuenda active korvi-rida. Idempotentne cart_id'l. Completed/stopped
// korvi EI taasaktiveeri (ainult active uueneb). Kutsub store-route (kassa e-posti sisestusel).
export async function upsertAbandonedCart(
  input: { cartId: string; email: string; locale?: string },
  client?: Client
): Promise<AbandonedCart | null> {
  const cartId = String(input.cartId || "").slice(0, 200)
  const email = normalizeEmail(input.email)
  const locale = normalizeLocale(input.locale)
  if (!cartId || !email) return null
  return withClient(client, async (c) => {
    const r = await c.query<AbandonedCart>(
      `INSERT INTO abandoned_cart (id, cart_id, email, locale, status, unsubscribe_token)
       VALUES ($1, $2, $3, $4, 'active', $5)
       ON CONFLICT (cart_id) DO UPDATE SET
         email = EXCLUDED.email,
         locale = EXCLUDED.locale,
         updated_at = now()
       WHERE abandoned_cart.status = 'active'
       RETURNING *`,
      ["abc_" + cartId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 60), cartId, email, locale, genToken()]
    )
    return r.rows[0] ?? null
  })
}

// Tellimus lõpule viidud → märgi KÕIK selle e-posti active korvid completed (meeldetuletust ei saadeta).
// E-posti-põhine (mitte cart_id) — robust: order ei pruugi kanda cart_id'd, aga e-post on alati olemas.
export async function markCartsCompletedByEmail(email: string, client?: Client): Promise<number> {
  const e = normalizeEmail(email)
  if (!e) return 0
  return withClient(client, async (c) => {
    const r = await c.query(
      `UPDATE abandoned_cart
         SET status = 'completed', completed_at = now(), updated_at = now()
       WHERE lower(email) = $1 AND status = 'active'`,
      [e]
    )
    return r.rowCount ?? 0
  })
}

// Korvi-meeldetuletuse loobumise-lingilt (ct-token). ÜHTNE SUPPRESSION (parandus #1):
//  (1) peata KÕIK selle e-posti active korvid (stopped),
//  (2) kirjuta/uuenda newsletter_consent 'unsubscribed' → ka tulevane ostu-nõusolek + korv suppressitud.
// Tagastab {email, locale} või null (tundmatu token). Idempotentne. Töötab alati (ka lipu maas).
export async function unsubscribeCartByToken(
  token: string,
  client?: Client
): Promise<{ email: string; locale: string } | null> {
  const t = String(token || "")
  if (!t) return null
  return withClient(client, async (c) => {
    const found = await c.query<AbandonedCart>(
      `SELECT * FROM abandoned_cart WHERE unsubscribe_token = $1`,
      [t]
    )
    const cart = found.rows[0]
    if (!cart) return null
    const email = normalizeEmail(cart.email)
    const locale = normalizeLocale(cart.locale)

    // (1) peata kõik selle e-posti active korvid
    await c.query(
      `UPDATE abandoned_cart SET status = 'stopped', updated_at = now()
       WHERE lower(email) = $1 AND status = 'active'`,
      [email]
    )

    // (2) ühtne suppression: newsletter_consent 'unsubscribed' (ei lisa aktiivsesse listi — suppression-kirje)
    await c.query(
      `INSERT INTO newsletter_consent
         (id, email, locale, source, status, consent_text_version, unsubscribe_token, unsubscribed_at)
       VALUES ($1, $2, $3, 'cart', 'unsubscribed', $4, $5, now())
       ON CONFLICT (lower(email)) DO UPDATE SET
         status = 'unsubscribed',
         unsubscribed_at = COALESCE(newsletter_consent.unsubscribed_at, now()),
         updated_at = now()`,
      [genId(), email, locale, CONSENT_TEXT_VERSION, genToken()]
    )
    return { email, locale }
  })
}

// Loobunu (newsletter unsubscribed) → peata korvi-meeldetuletus (parandus #1b). Ei saadeta edasi.
export async function markCartStopped(id: string, client?: Client): Promise<void> {
  await withClient(client, async (c) => {
    await c.query(
      `UPDATE abandoned_cart SET status = 'stopped', updated_at = now() WHERE id = $1`,
      [id]
    )
  })
}

// Leia meeldetuletust vajavad active korvid (job, iga ~15 min):
//   reminder_count = 0 JA created_at <= now − 1h   → esimene meeldetuletus
//   reminder_count = 1 JA last_reminder_at <= now − 24h → teine (viimane)
// reminder_count >= 2 EI tule (max 2). `now` injekteeritav (test).
export async function findDueReminders(
  now: Date = new Date(),
  client?: Client
): Promise<AbandonedCart[]> {
  const nowIso = now.toISOString()
  return withClient(client, async (c) => {
    const r = await c.query<AbandonedCart>(
      `SELECT * FROM abandoned_cart
        WHERE status = 'active'
          AND (
            (reminder_count = 0 AND created_at      <= ($1::timestamptz - interval '1 hour'))
            OR
            (reminder_count = 1 AND last_reminder_at <= ($1::timestamptz - interval '24 hours'))
          )
        ORDER BY created_at ASC
        LIMIT 500`,
      [nowIso]
    )
    return r.rows
  })
}

// Meeldetuletus saadetud → suurenda loendur + ajatempel. Jõuab 2-ni → findDueReminders ei vali enam.
export async function markReminderSent(id: string, client?: Client): Promise<void> {
  await withClient(client, async (c) => {
    await c.query(
      `UPDATE abandoned_cart
         SET reminder_count = reminder_count + 1, last_reminder_at = now(), updated_at = now()
       WHERE id = $1`,
      [id]
    )
  })
}

// Retentsioon: kustuta vanad korvi-read (30p puutumata). Hoiab tabeli väikesena. Kutsub job perioodiliselt.
export async function cleanupAbandonedCarts(client?: Client): Promise<number> {
  return withClient(client, async (c) => {
    const r = await c.query(
      `DELETE FROM abandoned_cart WHERE updated_at < (now() - interval '30 days')`
    )
    return r.rowCount ?? 0
  })
}
