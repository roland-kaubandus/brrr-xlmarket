/**
 * homepage-settings — avalehe seadete SSoT (HARD #5: üks moodul, mitu kutsujat).
 * Kiht xl_setting (lib/xl-setting.ts) PEAL: parsib/serialiseerib avalehe JSON-väärtused
 * ja annab tüübitud vaikeväärtused. Kutsujad:
 *   - api/admin/homepage-settings  (GET/POST — XL Admin + storefront proxy)
 *   - loaders/hydrate-l1l2-overrides (boot-sünk, l1_l2_overrides)
 *
 * Väärtused EI ole saladused (äriparameetrid) — HARD #11 ei kehti.
 */
import type { Client } from "pg"
import { getSetting, setSetting } from "./xl-setting.js"

export const HOMEPAGE_OVERRIDES_KEY = "homepage_overrides"
export const SLIDER_PINS_KEY = "slider_pins"
export const SLIDER_EXCLUDES_KEY = "slider_excludes"
export const L1L2_OVERRIDES_KEY = "l1_l2_overrides"

export interface HomepageOverridesDoc {
  overrides: Record<string, string[]>
}

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/** Avalehe L1-mooduli override'id. Vaikimisi tühi. */
export async function getHomepageOverrides(pg: Client): Promise<HomepageOverridesDoc> {
  const parsed = parseJson<Partial<HomepageOverridesDoc>>(
    await getSetting(pg, HOMEPAGE_OVERRIDES_KEY),
    {}
  )
  return {
    overrides:
      parsed.overrides && typeof parsed.overrides === "object"
        ? (parsed.overrides as Record<string, string[]>)
        : {},
  }
}

export async function setHomepageOverrides(
  pg: Client,
  doc: HomepageOverridesDoc,
  changedBy?: string | null
) {
  return setSetting(pg, HOMEPAGE_OVERRIDES_KEY, JSON.stringify({ overrides: doc.overrides }), {
    changedBy: changedBy ?? null,
    reason: "homepage overrides update",
  })
}

/** Slaidri käsitsi-kinnitatud tooted (handle[], järjekorras). */
export async function getSliderPins(pg: Client): Promise<string[]> {
  const arr = parseJson<unknown>(await getSetting(pg, SLIDER_PINS_KEY), [])
  return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : []
}

export async function setSliderPins(pg: Client, handles: string[], changedBy?: string | null) {
  const clean = Array.from(new Set(handles.filter((h) => typeof h === "string" && h.trim()))).slice(0, 24)
  return setSetting(pg, SLIDER_PINS_KEY, JSON.stringify(clean), {
    changedBy: changedBy ?? null,
    reason: "slider pins update",
  })
}

/** Slaidrist käsitsi-välistatud tooted (handle[]). */
export async function getSliderExcludes(pg: Client): Promise<string[]> {
  const arr = parseJson<unknown>(await getSetting(pg, SLIDER_EXCLUDES_KEY), [])
  return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : []
}

export async function setSliderExcludes(pg: Client, handles: string[], changedBy?: string | null) {
  const clean = Array.from(new Set(handles.filter((h) => typeof h === "string" && h.trim()))).slice(0, 200)
  return setSetting(pg, SLIDER_EXCLUDES_KEY, JSON.stringify(clean), {
    changedBy: changedBy ?? null,
    reason: "slider excludes update",
  })
}
