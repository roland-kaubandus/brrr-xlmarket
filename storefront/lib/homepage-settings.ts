import "server-only"
import { medusaAdminFetch } from "@/lib/medusa-admin"

/**
 * Avalehe seaded (L1-mooduli overrides + slaidri pins/excludes) elavad backend'i
 * ANDMEBAASIS (xl_setting), MITTE storefront-konteineri failis (Tarmo correction 1,
 * 2026-12-29). Storefront'il pole otse-DB — loeb/kirjutab backend route'i kaudu
 * teenuskonto-tokeniga (medusaAdminFetch). Redeploy EI kaota enam admin-sisestust.
 *
 * Tõrke korral (backend maas / auth) → tühjad vaikeväärtused: avaleht renderdub ikka
 * (default-BFS featured, slaider masin-valikuga), ükski override lihtsalt ei rakendu.
 */

export interface HomepageSettings {
  overrides: Record<string, string[]>
  sliderPins: string[]
  sliderExcludes: string[]
}

const EMPTY: HomepageSettings = { overrides: {}, sliderPins: [], sliderExcludes: [] }

interface RawSettings {
  overrides?: Record<string, string[]>
  slider_pins?: string[]
  slider_excludes?: string[]
}

function strArr(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []
}

export async function getHomepageSettings(): Promise<HomepageSettings> {
  try {
    const data = await medusaAdminFetch<RawSettings>("/admin/homepage-settings", {
      cache: "no-store",
    })
    return {
      overrides:
        data.overrides && typeof data.overrides === "object" ? data.overrides : {},
      sliderPins: strArr(data.slider_pins),
      sliderExcludes: strArr(data.slider_excludes),
    }
  } catch {
    return EMPTY
  }
}

export type HomepageSettingKey = "homepage_overrides" | "slider_pins" | "slider_excludes"

export async function setHomepageSetting(
  key: HomepageSettingKey,
  value: unknown
): Promise<{ ok: boolean; changed: boolean }> {
  const res = await medusaAdminFetch<{ ok?: boolean; changed?: boolean }>(
    "/admin/homepage-settings",
    { method: "POST", body: { key, value }, cache: "no-store" }
  )
  return { ok: !!res.ok, changed: !!res.changed }
}
