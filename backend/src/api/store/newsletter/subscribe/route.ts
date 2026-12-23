import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { recordConfirmedConsent, findByEmail } from "../../../../modules/newsletter/db"
import {
  isValidEmail,
  normalizeIp,
  isHoneypotFilled,
  SlidingWindowRateLimiter,
  PUBLIC_FORM_SOURCES,
  shouldSendWelcome,
} from "../../../../modules/newsletter/logic"
import { sendNewsletterWelcome } from "../../../../lib/email"

// JALUS single opt-in (GO #2, 2026-12-08: double opt-in asendatud). Sama mudel kui kassa (consent):
// selgesõnaline tegevus (aadressi sisestus + "Telli") = nõusolek → aadress KOHE confirmed, source=footer.
// Kinnituskirja ASEMEL saadame TERVITUSKIRJA (ei nõua klõpsu); sees ühe-kliki loobumise-link.
//
// Kaitsed (HARD RULE #6 — turvaline vaikeväärtus):
//   1) Kogumis-lipp vaikimisi OFF (NEWSLETTER_COLLECTION_ENABLED) → 403, sama mis consent.
//   2) Honeypot: peidetud väli täidetud → bot → VAIKNE 200 no-op (ei viga, ei DB-kirjet, ei kirja).
//   3) Rate-limit per-IP → üle limiidi 429 (ei lase botil ridu + kirju vorpida).
//   4) Vastus EI leki, kas aadress on juba olemas: alati sama geneeriline 200.
//   5) Tervituskiri uuele + taasaktiveeritud (varem loobunud) + pending tellijale. AINULT
//      juba-AKTIIVNE tellija (status=confirmed JA unsubscribed_at tühi) → ei korda kirja (väldib spämmi).

function collectionEnabled(): boolean {
  return process.env.NEWSLETTER_COLLECTION_ENABLED === "true"
}

// Per-IP: max 5 tellimust 10 min akna kohta (inimene vajab ühte; bot proovib palju).
// Modulitasandil (üks instants protsessi kohta) — vt SlidingWindowRateLimiter kommentaari.
const limiter = new SlidingWindowRateLimiter(5, 10 * 60 * 1000)

// Storefront AVALIK baas-URL tervituskirja loobumis-lingile. STORE_URL = avalik (nt https://staging.xlmarket.ee);
// MITTE STOREFRONT_URL (see on sisevõrgu http://storefront:3030, ei kõlba kirja-lingiks).
function storefrontBase(): string {
  return (process.env.STORE_URL || "https://xlmarket.ee").trim().replace(/\/+$/, "")
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  if (!collectionEnabled()) {
    res.status(403).json({ ok: false, error: "newsletter collection disabled" })
    return
  }

  const body = (req.body ?? {}) as Record<string, unknown>

  // 2) Honeypot — bot täitis peidetud välja → teeskle edu, ÄRA tee midagi (HARD RULE #6).
  if (isHoneypotFilled(body.website)) {
    console.log("[newsletter] subscribe honeypot vallandus → vaikne no-op (bot)")
    res.status(200).json({ ok: true })
    return
  }

  const email = body.email
  if (!isValidEmail(email)) {
    res.status(400).json({ ok: false, error: "valid email required" })
    return
  }
  const locale = typeof body.locale === "string" ? body.locale : "et"
  // Allikas kehast, AGA ainult avaliku-vormi lubatud väärtused (header/footer). Muu/puudu → footer.
  // (checkout/account on serveri-poolt seatavad; klient ei tohi neid võltsida.)
  const source = (PUBLIC_FORM_SOURCES as readonly string[]).includes(String(body.source))
    ? (body.source as "header" | "footer")
    : "footer"

  const xff = (req.headers["x-forwarded-for"] as string | undefined) ?? null
  const directIp = req.ip ?? (req.socket && req.socket.remoteAddress) ?? null
  const ua = (req.headers["user-agent"] as string | undefined) ?? null

  // 3) Rate-limit per-IP (normaliseeritud XFF esimene aadress; puudu → "unknown" ühine ämber).
  const ipKey = normalizeIp(xff, directIp) || "unknown"
  if (!limiter.check(ipKey)) {
    console.log(`[newsletter] subscribe rate-limit ületatud ip=${ipKey}`)
    res.status(429).json({ ok: false, error: "too many requests" })
    return
  }

  try {
    // Oli juba AKTIIVNE tellija ENNE seda kutset? (status=confirmed JA pole loobunud) → ära korda
    // tervituskirja (väldib spämmi + spam-vektorit). Varem LOOBUNU (unsubscribed_at täidetud) või
    // pending EI ole aktiivne → taasaktiveerub + SAAB tervituskirja (Tarmo 2026-12-08 parandus).
    const prior = await findByEmail(email as string)
    const sendWelcome = shouldSendWelcome(prior)

    const row = await recordConfirmedConsent({
      email: email as string,
      locale,
      source: "footer",
      xff,
      ip: directIp,
      userAgent: ua,
    })

    // Tervituskiri uuele + taasaktiveeritud + pending tellijale. unsubscribeUrl = brauseri-link (kuvatakse
    // kirjas); oneClickUrl = List-Unsubscribe-Post sihtmärk. Mõlemad ehitatud row.unsubscribe_token'ist.
    if (sendWelcome) {
      const base = storefrontBase()
      const tok = encodeURIComponent(row.unsubscribe_token)
      const unsubscribeUrl = `${base}/api/newsletter/unsubscribe?token=${tok}&locale=${encodeURIComponent(row.locale)}`
      const oneClickUrl = `${base}/api/newsletter/unsubscribe?token=${tok}`
      try {
        await sendNewsletterWelcome(row.email, row.locale, unsubscribeUrl, oneClickUrl)
      } catch (e) {
        // SILENT-OK: tervituskiri kukkus → logi, AGA vastus jääb 200: NÕUSOLEK-rida (kriitiline andmed)
        // ON JUBA salvestatud (idempotentne) → ainult tervituskiri jäi saatmata, EI ole andmekadu.
        // Ära leki viga vormile.
        console.error("[newsletter] tervituskirja saatmine ebaõnnestus:", e)
      }
    }

    // 4) Alati sama geneeriline vastus (ei paljasta, kas aadress oli juba olemas/kinnitatud).
    res.status(200).json({ ok: true })
  } catch (e) {
    console.error("[newsletter] subscribe (recordConfirmedConsent) ebaõnnestus:", e)
    res.status(500).json({ ok: false, error: "subscribe failed" })
  }
}
