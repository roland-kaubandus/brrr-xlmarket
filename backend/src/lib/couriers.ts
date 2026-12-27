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
}

let cache: Courier[] | null = null

function loadRaw(): Courier[] {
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
      const src = Array.isArray(doc.couriers) ? doc.couriers : []
      const out: Courier[] = []
      for (const c of src) {
        if (!c || typeof c !== "object" || !c.slug) continue
        out.push({
          slug: String(c.slug),
          name: String(c.name || c.slug),
          url_template: c.url_template != null ? String(c.url_template) : null,
        })
      }
      if (out.length) return out
    } catch {
      /* proovi järgmist kandidaati */
    }
  }
  // Fail-safe: ainult "muu" (link kohustuslik) → UI ei kuku, kui yaml puudub.
  return [{ slug: "muu", name: "Muu", url_template: null }]
}

export function listCouriers(): Courier[] {
  if (!cache) cache = loadRaw()
  return cache
}

export function findCourier(slug: string | null | undefined): Courier | null {
  if (!slug) return null
  const s = String(slug).trim().toLowerCase()
  return listCouriers().find((c) => c.slug.toLowerCase() === s) || null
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

/** Testiks: lähtesta cache. */
export function _resetCourierCache(): void {
  cache = null
}
