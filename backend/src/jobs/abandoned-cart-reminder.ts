/**
 * abandoned-cart-reminder — pooleli jäetud korvi meeldetuletuse job (Pakett 2 osa B).
 *
 * Õiguslik alus: õigustatud huvi (ESS §103¹) — olemasoleva kliendisuhte raames sarnaste toodete
 * meeldetuletus. Aadress kassas sisestatud + tellimus pooleli → meeldetuletus 30 min pärast (vaikimisi,
 * CART_REMINDER_DELAYS_MIN), teine 24h pärast (max 2), siis stopp. Tellimus lõpule → completed
 * (order-placed). Loobunu → stopped. TÜHI korv (kõik tooted eemaldatud / hiljemaks viidud) → EI saada.
 *
 * KEELDUDE-NIMEKIRI (parandus #1b): enne SAATMIST kontrolli isUnsubscribed(email) → kui loobunud,
 * EI saadeta + korv stopped. HARD RULE #6: masin töötab ise, fail-loud Telegram süsteemse vea korral.
 * HARD RULE #5: kogumis-lipp NEWSLETTER_COLLECTION_ENABLED väravdab (enne go-live no-op).
 *
 * In-container scheduled job (lühikesed transaktsioonid, oma pg-klient db.ts kaudu) — EI võta host
 * stack-lukku (HARD RULE #9 regiim = host-skriptid; konteiner recreate'itakse koos stackiga).
 */
import type { MedusaContainer } from "@medusajs/framework/types"
import {
  findDueReminders,
  markReminderSent,
  markCartStopped,
  cleanupAbandonedCarts,
  isUnsubscribed,
  cartHasItems,
} from "../modules/newsletter/db.js"
import { sendAbandonedCartReminder } from "../lib/email.js"
import { notifyTelegram } from "../lib/telegram.js"
import { shouldSendCartReminder } from "../modules/newsletter/logic.js"

// Storefront AVALIK baas-URL (sama SSoT mis subscribe-route): STORE_URL (nt https://staging.xlmarket.ee).
function storefrontBase(): string {
  return (process.env.STORE_URL || "https://xlmarket.ee").trim().replace(/\/+$/, "")
}

export default async function abandonedCartReminder(container: MedusaContainer) {
  const logger = container.resolve("logger")
  if (process.env.NEWSLETTER_COLLECTION_ENABLED !== "true") return // lipp maas → no-op

  try {
    const base = storefrontBase()
    const due = await findDueReminders(new Date())
    let sent = 0
    let blocked = 0
    let suppressed = 0
    let emptied = 0
    const failed: string[] = []

    for (const cart of due) {
      try {
        // KEELDUDE-värav (parandus #1b, PUHAS predikaat): loobunu → EI saada + peata korv.
        const unsubscribed = await isUnsubscribed(cart.email)
        if (!shouldSendCartReminder({ collectionEnabled: true, unsubscribed })) {
          await markCartStopped(cart.id)
          suppressed++
          continue
        }

        // TÜHJA-KORVI värav (Pakett 2 osa B): kui klient on tooted eemaldanud VÕI "Salvesta
        // hiljemaks" nimekirja viinud → korv tühi → EI saada meeldetuletust + peata korv
        // (Tarmo: "hiljemaks viidud tooted EI käivita korvi meeldetuletust"). Kontroll SAATMISE
        // hetkel (mitte capture-hetkel) → kajastab korvi praegust sisu.
        if (!(await cartHasItems(cart.cart_id))) {
          await markCartStopped(cart.id)
          emptied++
          continue
        }

        const locale = cart.locale || "et"
        const cartUrl = `${base}/${encodeURIComponent(locale)}/ostukorv`
        const tok = encodeURIComponent(cart.unsubscribe_token)
        const unsubscribeUrl = `${base}/api/newsletter/unsubscribe?token=${tok}&locale=${encodeURIComponent(locale)}`
        const oneClickUrl = `${base}/api/newsletter/unsubscribe?token=${tok}`
        const reminderNumber = cart.reminder_count + 1 // 1 = esimene (30 min), 2 = teine (24h)

        const result = await sendAbandonedCartReminder(
          cart.email, locale, cartUrl, unsubscribeUrl, oneClickUrl, reminderNumber
        )
        if (result.sent) {
          // Päriselt SMTP-sse antud → suurenda loendur (jõuab 2-ni → findDueReminders ei vali enam).
          await markReminderSent(cart.id)
          sent++
        } else {
          // Värav blokeeris (EMAIL_DISABLED kill-switch VÕI allowlist) → loendurit EI suurendata,
          // korv jääb due'ks → proovib järgmisel tiksul uuesti (kill-switch cutover-akna järel maas →
          // meeldetuletus läheb siis välja, mitte "vaikselt saadetuks märgitud ilma kirjata").
          blocked++
        }
      } catch (err) {
        // SILENT-OK: üksik kukkumine → skip + jätka (HARD RULE #5 kukkumis-granulaarsus). EI peata
        // kogu job'i. Korv jääb due'ks → proovitakse uuesti; failed[] loetakse job-kokkuvõttes.
        failed.push(cart.id)
        logger.error(`[CART] Meeldetuletus KUKKUS korvil ${cart.id}: ${(err as Error).message}`)
      }
    }

    // Retentsioon: korista vanad read (30p). Odav, kord jooksu kohta.
    const purged = await cleanupAbandonedCarts().catch(() => 0)

    if (due.length || purged) {
      // console.log (mitte logger.info) → garanteeritud nähtavus worker-logis, sama tase kui [EMAIL]
      // (logger.info neelatakse worker'i log-tasemel). Nähtavus = HARD RULE #6.
      console.log(
        `[CART] ${due.length} korvi due — saadetud ${sent}, blokeeritud ${blocked}, ` +
          `loobunu ${suppressed}, tühi-korv ${emptied}, vigu ${failed.length}, koristatud ${purged}`
      )
    }
    // Süsteemne viga: KÕIK partii kukkus (API maas) → Telegram (fail-loud).
    if (due.length > 0 && failed.length === due.length) {
      await notifyTelegram(
        `🛒❌ Pooleli-korvi meeldetuletus: KÕIK ${due.length} kirja kukkus (API maas?).`
      ).catch(() => {})
    }
  } catch (err) {
    const msg = (err as Error).message
    logger.error(`[CART] abandoned-cart-reminder job KUKKUS: ${msg}`)
    await notifyTelegram(`🛒❌ abandoned-cart-reminder job KUKKUS: ${msg}`).catch(() => {})
  }
}

export const config = {
  name: "abandoned-cart-reminder",
  schedule: "*/15 * * * *", // iga 15 min (Node timer-limiidi sees)
}
