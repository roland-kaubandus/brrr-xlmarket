// E-poe sündmuste SSoT (HARD RULE #5: üks transform, kõik sihtmärgid). Saadab ühe
// kutsega GA4 (standard e-commerce event'id) + Meta Pixel (standard event'id). Iga sink
// on KAHEKORDSELT väravatatud: (1) nõusolek (analytics → GA4, marketing → Pixel),
// (2) kohalolu (window.gtag / window.fbq olemas). Ilma ID-ta → funktsioonid pole laetud
// → vaikne no-op (kood valmis + testitav ENNE konto loomist). PostHog jääb oma call-site'idele.
//
// Summad: Medusa salvestab hinnad SENTIDES → value = amount / 100 (eurod).

import { hasAnalyticsConsent, hasMarketingConsent } from "@/lib/consent"

export type TrackItem = {
  id: string
  name?: string
  price?: number // eurodes (juba /100)
  quantity?: number
}

type Gtag = (...a: unknown[]) => void
type Fbq = (...a: unknown[]) => void

function gtag(): Gtag | null {
  if (typeof window === "undefined") return null
  const w = window as unknown as { gtag?: Gtag }
  return typeof w.gtag === "function" ? w.gtag : null
}
function fbq(): Fbq | null {
  if (typeof window === "undefined") return null
  const w = window as unknown as { fbq?: Fbq }
  return typeof w.fbq === "function" ? w.fbq : null
}

function toCents(eur: number): number {
  return Math.round(eur * 100) / 100
}

// Toote vaade.
export function trackViewItem(item: TrackItem, currency = "EUR"): void {
  const value = item.price ?? 0
  if (hasAnalyticsConsent()) {
    gtag()?.("event", "view_item", {
      currency,
      value,
      items: [{ item_id: item.id, item_name: item.name, price: item.price, quantity: 1 }],
    })
  }
  if (hasMarketingConsent()) {
    fbq()?.("track", "ViewContent", {
      content_ids: [item.id],
      content_name: item.name,
      content_type: "product",
      value: toCents(value),
      currency,
    })
  }
}

// Korvi lisamine.
export function trackAddToCart(item: TrackItem, currency = "EUR"): void {
  const qty = item.quantity ?? 1
  const value = (item.price ?? 0) * qty
  if (hasAnalyticsConsent()) {
    gtag()?.("event", "add_to_cart", {
      currency,
      value,
      items: [{ item_id: item.id, item_name: item.name, price: item.price, quantity: qty }],
    })
  }
  if (hasMarketingConsent()) {
    fbq()?.("track", "AddToCart", {
      content_ids: [item.id],
      content_name: item.name,
      content_type: "product",
      value: toCents(value),
      currency,
    })
  }
}

// Kassasse liikumine.
export function trackBeginCheckout(value: number, currency = "EUR", items: TrackItem[] = []): void {
  if (hasAnalyticsConsent()) {
    gtag()?.("event", "begin_checkout", {
      currency,
      value,
      items: items.map((i) => ({ item_id: i.id, item_name: i.name, price: i.price, quantity: i.quantity ?? 1 })),
    })
  }
  if (hasMarketingConsent()) {
    fbq()?.("track", "InitiateCheckout", {
      value: toCents(value),
      currency,
      num_items: items.reduce((n, i) => n + (i.quantity ?? 1), 0) || undefined,
    })
  }
}

// Ost (koos summaga — Tarmo nõue).
export function trackPurchase(args: {
  transactionId: string | null
  value: number
  currency?: string
  items?: TrackItem[]
}): void {
  const currency = args.currency || "EUR"
  if (hasAnalyticsConsent()) {
    gtag()?.("event", "purchase", {
      transaction_id: args.transactionId || undefined,
      currency,
      value: args.value,
      items: (args.items || []).map((i) => ({ item_id: i.id, item_name: i.name, price: i.price, quantity: i.quantity ?? 1 })),
    })
  }
  if (hasMarketingConsent()) {
    fbq()?.("track", "Purchase", {
      value: toCents(args.value),
      currency,
      content_ids: (args.items || []).map((i) => i.id),
      content_type: "product",
    })
  }
}
