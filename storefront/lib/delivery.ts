import { formatPrice } from "@/lib/medusa"
import { getTranslations, tf, isValidLocale, defaultLocale } from "@/lib/i18n"

/**
 * Tarne SSoT (HARD #5: üks tõde kogu poes).
 *
 * Tarmo 2026-12-29 (lubaduste-audit): "tasuta tarne" EI OLE enam poe lubadus —
 * eemaldatud KÕIKJALT (ostukorvi progress-riba, lävi, tootekaardi badge, jalus,
 * juriidilised lehed). Ühtne tarnehind. Tarneaeg reaalne vahemik.
 *
 * Vorming (koma vs punkt, €-asend) tuleb olemasolevast locale-teadlikust
 * formatPrice'ist — SIIN EI kodeerita keelespetsiifilist kirjapilti (HARD #14).
 * Tarneaja-silt tuleb sõnastikust (messages/*.json → "delivery.leadTime").
 */

/** Kas pood pakub tasuta tarnet? EI (Tarmo 2026-12-29). */
export const FREE_SHIPPING = false

/** Ühtne tarnehind sentides. */
export const SHIPPING_FEE_CENTS = 499

/** Reaalne tarneaja-vahemik (päevades) — kasutatud ka struktuurselt vajadusel. */
export const DELIVERY_DAYS_MIN = 3
export const DELIVERY_DAYS_MAX = 15

/** "4,99 €" (et) / "€4.99" (en) — läbi locale-teadliku formatPrice'i. */
export function shippingFeeLabel(locale?: string): string {
  return formatPrice(SHIPPING_FEE_CENTS, "EUR", locale)
}

/**
 * Tarneaja-silt: "3–15 päeva" (et) / "3–15 days" (en). Vahemik tuleb SSoT
 * konstantidest; ainult sõna erineb keeleti (üks koht, mitte hajutatud ternaarid).
 */
export function deliveryLeadTimeLabel(locale?: string): string {
  const range = `${DELIVERY_DAYS_MIN}\u2013${DELIVERY_DAYS_MAX}`
  const loc = locale && isValidLocale(locale) ? locale : defaultLocale
  return tf(getTranslations(loc), "j43.ui.deliveryLeadTime", { range })
}
