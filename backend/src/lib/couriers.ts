/**
 * couriers.ts — KULLERITE SSoT loader (Moodul 2 jälgimislink, Tarmo 2026-12-27).
 *
 * Loeb kullerite nimekirja + jälgimislingi-mallid `config/couriers.yaml`-ist (host) või
 * `backend/src/data/couriers.generated.yaml`-ist (konteiner). Uus kuller = YAML-plokk, 0 koodi
 * (HARD RULE #14). `trackingUrlFor(slug, code)` genereerib lingi mallist (`{code}` → kood).
 *
 * HARD RULE #5 — ÜKS allikas: sama list toidab admin-dropdown'i (route GET), auto-link'i
 * (route POST) ja (tulevikus) kliendi-kirja. Ei triivi.
 */
import { readFileSync } from "fs"
import { resolve } from "path"
import yaml from "js-yaml"

export type Courier = {
  slug: string
  name: string
  url_template: string | null
  /** Kas kuller-mall on päris-pakil kinnitatud? Kinnitamata → kiri kasutab varulinki (17TRACK). */
  confirmed: boolean
}

type FallbackTracking = { name: string; url_template: string } | null

let cache: Courier[] | null = null
let fallbackCache: FallbackTracking | undefined // undefined = pole veel loetud; null = puudub

function loadDoc(): Record<string, any> | null {
  const candidates = [
    resolve(process.cwd(), "config/couriers.yaml"),
    resolve(process.cwd(), "../config/couriers.yaml"),
    "/app/config/couriers.yaml",
    resolve(process.cwd(), "src/data/couriers.generated.yaml"),
    resolve(process.cwd(), "backend/src/data/couriers.generated.yaml"),
    "/app/src/data/couriers.generated.yaml",
  ]
  for (const p of candidates) {
    try {
      const doc = (yaml.load(readFileSync(p, "utf8")) || {}) as Record<string, any>
      if (Array.isArray(doc.couriers) && doc.couriers.length) return doc
    } catch {
      /* proovi järgmist kandidaati */
    }
  }
  return null
}

function loadRaw(): { couriers: Courier[]; fallback: FallbackTracking } {
  const doc = loadDoc()
  if (doc) {
    const out: Courier[] = []
    for (const c of doc.couriers as any[]) {
      if (!c || typeof c !== "object" || !c.slug) continue
      out.push({
        slug: String(c.slug),
        name: String(c.name || c.slug),
        url_template: c.url_template != null ? String(c.url_template) : null,
        confirmed: c.confirmed === true,
      })
    }
    const ft = doc.fallback_tracking && typeof doc.fallback_tracking === "object" ? doc.fallback_tracking : null
    const fallback: FallbackTracking = ft && ft.url_template
      ? { name: String(ft.name || "fallback"), url_template: String(ft.url_template) }
      : null
    if (out.length) return { couriers: out, fallback }
  }
  // Fail-safe: ainult "muu" (link kohustuslik) → UI ei kuku, kui yaml puudub.
  return { couriers: [{ slug: "muu", name: "Muu", url_template: null, confirmed: false }], fallback: null }
}

function ensureLoaded(): void {
  if (cache && fallbackCache !== undefined) return
  const { couriers, fallback } = loadRaw()
  cache = couriers
  fallbackCache = fallback
}

export function listCouriers(): Courier[] {
  ensureLoaded()
  return cache!
}

export function findCourier(slug: string | null | undefined): Courier | null {
  if (!slug) return null
  const s = String(slug).trim().toLowerCase()
  return listCouriers().find((c) => c.slug.toLowerCase() === s) || null
}

/** Kas kulleri mall on kinnitatud (päris-pakil üle kontrollitud)? Tundmatu/malli-ta → false. */
export function isCourierConfirmed(slug: string | null | undefined): boolean {
  const c = findCourier(slug)
  return Boolean(c && c.url_template && c.confirmed)
}

/**
 * Genereerib jälgimislingi malli + koodi järgi. Tagastab null, kui malli pole ("muu" või
 * tundmatu slug) → kutsuja nõuab käsitsi-linki. Kood URL-kodeeritakse (ohutus).
 */
export function trackingUrlFor(slug: string | null | undefined, code: string): string | null {
  const c = findCourier(slug)
  if (!c || !c.url_template) return null
  const trimmed = String(code || "").trim()
  if (!trimmed) return null
  return c.url_template.replace(/\{code\}/g, encodeURIComponent(trimmed))
}

/**
 * Universaalne varu-jälgimislink (17TRACK): auto-tuvastab kulleri koodi järgi. Kasutatakse kui
 * kuller-mall puudub VÕI on kinnitamata → kliendil on ALATI toimiv link. null kui varulinki pole.
 */
export function fallbackTrackingUrl(code: string): string | null {
  ensureLoaded()
  if (!fallbackCache) return null
  const trimmed = String(code || "").trim()
  if (!trimmed) return null
  return fallbackCache.url_template.replace(/\{code\}/g, encodeURIComponent(trimmed))
}

/** Testiks: lähtesta cache. */
export function _resetCourierCache(): void {
  cache = null
  fallbackCache = undefined
}
