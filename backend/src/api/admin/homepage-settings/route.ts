/**
 * /admin/homepage-settings — avalehe seaded (slaider-pins/excludes + L1-mooduli overrides)
 * ANDMEBAASIS (xl_setting), MITTE konteineri-failis (Tarmo correction 1, 2026-12-29).
 *
 * MIKS: Coolify redeploy = docker recreate → konteineri-faili (process.cwd()/data/*.json)
 * admin-sisestus HÄVIB. DB jääb → püsiv. Storefront (ei oma DB-d) loeb/kirjutab SIIA proxy
 * kaudu (app/api/admin/homepage-settings + lib/homepage-settings.ts).
 *
 * GET  → { overrides, slider_pins, slider_excludes }
 * POST { key, value } → salvesta üks võti (logib xl_setting_history'sse). Lubatud key'd:
 *        homepage_overrides | slider_pins | slider_excludes.
 *
 * Väärtused EI ole saladused (äriparameetrid) — HARD #11 ei kehti.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import {
  getHomepageOverrides,
  setHomepageOverrides,
  getSliderPins,
  setSliderPins,
  getSliderExcludes,
  setSliderExcludes,
} from "../../../lib/homepage-settings.js"

function makeClient(): Client {
  if (process.env.DATABASE_URL) {
    return new Client({ connectionString: process.env.DATABASE_URL })
  }
  return new Client({
    host: process.env.PGHOST || "localhost",
    port: Number(process.env.PGPORT) || 5435,
    user: process.env.PGUSER || "xlmarket",
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || "xlmarket",
  })
}

async function withPg<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = makeClient()
  await c.connect()
  try {
    return await fn(c)
  } finally {
    await c.end()
  }
}

function requireAdmin(req: MedusaRequest, res: MedusaResponse): string | null {
  const actor = (req as any).auth_context?.actor_id
  if (!actor) {
    res.status(401).json({ message: "Authentication required" })
    return null
  }
  return String(actor)
}

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const actor = requireAdmin(req, res)
  if (!actor) return
  try {
    const data = await withPg(async (c) => {
      const [overridesDoc, pins, excludes] = await Promise.all([
        getHomepageOverrides(c),
        getSliderPins(c),
        getSliderExcludes(c),
      ])
      return {
        overrides: overridesDoc.overrides,
        slider_pins: pins,
        slider_excludes: excludes,
      }
    })
    return res.json(data)
  } catch (err: any) {
    res.status(500).json({ message: err.message })
  }
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const actor = requireAdmin(req, res)
  if (!actor) return
  const body = (req.body ?? {}) as any
  const key = String(body.key || "").trim()
  try {
    const result = await withPg(async (c) => {
      if (key === "homepage_overrides") {
        const overrides =
          body.value && typeof body.value === "object" && body.value.overrides
            ? body.value.overrides
            : body.value && typeof body.value === "object"
              ? body.value
              : {}
        return setHomepageOverrides(c, { overrides }, actor)
      }
      if (key === "slider_pins") {
        if (!Array.isArray(body.value)) throw new Error("slider_pins value peab olema massiiv (handle[])")
        return setSliderPins(c, body.value, actor)
      }
      if (key === "slider_excludes") {
        if (!Array.isArray(body.value)) throw new Error("slider_excludes value peab olema massiiv (handle[])")
        return setSliderExcludes(c, body.value, actor)
      }
      throw new Error(`Lubamatu key: ${key} (lubatud: homepage_overrides | slider_pins | slider_excludes)`)
    })
    return res.json({ ok: true, key, changed: result.changed })
  } catch (err: any) {
    res.status(400).json({ message: err.message })
  }
}
