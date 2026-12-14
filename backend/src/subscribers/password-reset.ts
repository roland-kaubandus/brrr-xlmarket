import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { sendPasswordReset } from "../lib/email.js"
import { notifyTelegram } from "../lib/telegram.js"

// LEID 2 (2026-12-14): parooli-taastamise kiri. Medusa v2 emiteerib "auth.password_reset"
// sündmuse, kui klient kutsub POST /auth/customer/emailpass/reset-password (meie proxy
// /api/account/reset kaudu). Sündmuse data: { entity_id (=e-post), actor_type, token, metadata }.
// token = ühekordne 15-min JWT (Medusa workflow). Me ehitame reset-lingi ja saadame kirja.
//
// TURVALISUS (HARD RULE #11): reset-token on ühekordne lühiaegne JWT. EI logi täis-tokenit
// tavaoludes. Staging'us (EMAIL_DISABLED=true) kiri blokeeritakse väraval → test peab tokeni
// kätte saama → logime täis-tokeni AINULT kui RESET_TOKEN_DEBUG_LOG=true (staging-test, HR12 log).
// Prodis see lipp on maas → token EI jõua logisse.

interface PasswordResetEventData {
  entity_id: string
  actor_type?: string
  token: string
  metadata?: Record<string, unknown>
}

export default async function passwordResetHandler({
  event,
  container,
}: SubscriberArgs<PasswordResetEventData>) {
  const logger = container.resolve("logger")
  const data = event.data || ({} as PasswordResetEventData)

  // Ainult klientide parooli-taastamine (admin-kasutajad = actor_type "user" → eiran).
  if (data.actor_type && data.actor_type !== "customer") {
    return
  }

  const email = (data.entity_id || "").trim()
  const token = data.token || ""
  if (!email || !token) {
    // console.* — staging/prod konteineris LOG_LEVEL=error → logger.info/warn filtreeritakse välja.
    console.warn(`[RESET] auth.password_reset ilma e-posti/tokenita — vahele`)
    return
  }

  // Locale metadata'st (meie proxy edastab { locale } metadata'sse). Vaikimisi "et".
  const metaLocale = typeof data.metadata?.locale === "string" ? (data.metadata.locale as string) : "et"
  const locale = metaLocale.toLowerCase().startsWith("en") ? "en" : "et"

  // STORE_URL = storefront (vaikimisi https://xlmarket.ee; staging seab STORE_URL=staging.xlmarket.ee).
  const storeUrl = (process.env.STORE_URL || "https://xlmarket.ee").replace(/\/+$/, "")
  const resetUrl = `${storeUrl}/${locale}/reset-password?token=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`

  // Staging-test: kiri blokeeritakse allowlistiga → loeme tokeni logist (HR11: lipu taga, default off).
  // console.log (MITTE logger.info) — staging/prod konteineris LOG_LEVEL=error filtreeriks logger.info
  // välja → lipp oleks mittetoimiv (token ei jõuaks kunagi logisse). Lipp on default off → prodis vaikne.
  if (process.env.RESET_TOKEN_DEBUG_LOG === "true") {
    console.log(`[RESET][DEBUG] email=${email} token=${token}`)
    console.log(`[RESET][DEBUG] resetUrl=${resetUrl}`)
  }

  try {
    const res = await sendPasswordReset(email, locale, resetUrl)
    if (res.sent) {
      console.log(`[RESET] Parooli-taastamise kiri saadetud (${email})`)
    } else {
      // Väraval blokeeritud (staging allowlist / EMAIL_DISABLED) — nähtav logis, mitte viga.
      console.log(`[RESET] Parooli-taastamise kiri BLOKEERITUD väraval (${res.reason}) — ${email}`)
    }
  } catch (err) {
    const msg = (err as Error).message
    logger.error(`[RESET] Parooli-taastamise kiri KUKKUS (${email}): ${msg}`)
    await notifyTelegram(`🔑❌ Parooli-taastamise kiri KUKKUS (${email}): ${msg}`).catch(() => {})
  }
}

export const config: SubscriberConfig = {
  event: "auth.password_reset",
}
