import "server-only"
import { getHomepageSettings, setHomepageSetting } from "@/lib/homepage-settings"

/**
 * Avalehe L1-mooduli override'id (L1 handle → kuni 6 esiletõstetud handle't).
 * PÜSIVUS: loeb/kirjutab backend'i xl_setting DB-sse (vt lib/homepage-settings.ts),
 * MITTE enam konteineri-faili (process.cwd()/data/homepage-overrides.json), mis
 * redeploy'l hävis (Tarmo correction 1, 2026-12-29). Liides on sama → admin-route
 * (app/api/admin/homepage-overrides) ja page.tsx ei vaja muudatust.
 */

export interface HomepageOverridesDoc {
  overrides: Record<string, string[]>
}

export async function readHomepageOverrides(): Promise<HomepageOverridesDoc> {
  const s = await getHomepageSettings()
  return { overrides: s.overrides }
}

export async function writeHomepageOverrides(next: HomepageOverridesDoc): Promise<void> {
  await setHomepageSetting("homepage_overrides", { overrides: next.overrides })
}
