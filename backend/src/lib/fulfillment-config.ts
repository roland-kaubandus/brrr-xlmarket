/**
 * backend/src/lib/fulfillment-config.ts — TARNEVIISIDE SSoT loader (moodul 0).
 *
 * HARD RULE #14: uus tarneviis/kuller = YAML-rida config/fulfillment.yaml-is, 0 koodimuudatust.
 * HARD RULE #6: tundmatu/vigane → ohutu vaikimisi (ei ava sobimatut viisi).
 *
 * Kassa-loogika (moodul 6): korvis olevate toodete tarnija fulfillment_model'ite HULK →
 *   lubatud viisid = iga AKTIIVNE viis, mis toetab KÕIKI korvis esinevaid mudeleid (hulga lõige).
 */
import { readFileSync } from "fs"
import { resolve } from "path"
import yaml from "js-yaml"
import type { FulfillmentModel } from "./supplier-info.js"

export type FulfillmentMode = "courier" | "parcel_machine" | "pickup"

export interface FulfillmentMethod {
  key: string
  label_et: string
  mode: FulfillmentMode
  carrier: string
  fulfillment_models: FulfillmentModel[]
  requires: { phone?: boolean; address_full?: boolean }
  needs_parcel_terminal: boolean
  option_key: string
  active: boolean
}

let _methods: FulfillmentMethod[] | null = null

const VALID_MODES: ReadonlySet<string> = new Set(["courier", "parcel_machine", "pickup"])

function coerceMethod(key: string, raw: any): FulfillmentMethod | null {
  if (!raw || typeof raw !== "object") return null
  const mode = String(raw.mode || "").trim().toLowerCase()
  if (!VALID_MODES.has(mode)) return null
  const models = Array.isArray(raw.fulfillment_models)
    ? raw.fulfillment_models.map((m: any) => String(m).trim().toLowerCase()).filter(Boolean)
    : []
  if (!models.length) return null
  return {
    key,
    label_et: String(raw.label_et || key),
    mode: mode as FulfillmentMode,
    carrier: String(raw.carrier || "manual"),
    fulfillment_models: models as FulfillmentModel[],
    requires: {
      phone: raw.requires?.phone === true,
      address_full: raw.requires?.address_full === true,
    },
    needs_parcel_terminal: raw.needs_parcel_terminal === true,
    option_key: String(raw.option_key || key),
    active: raw.active !== false,
  }
}

export function loadFulfillmentConfig(): FulfillmentMethod[] {
  if (_methods) return _methods
  const candidates = [
    process.env.FULFILLMENT_CONFIG_PATH,
    resolve(process.cwd(), "config/fulfillment.yaml"),
    resolve(process.cwd(), "../config/fulfillment.yaml"),
    "/app/config/fulfillment.yaml",
    resolve(process.cwd(), "src/data/fulfillment.generated.yaml"),
    resolve(process.cwd(), "backend/src/data/fulfillment.generated.yaml"),
    "/app/src/data/fulfillment.generated.yaml",
  ].filter(Boolean) as string[]
  for (const p of candidates) {
    try {
      const doc = (yaml.load(readFileSync(p, "utf8")) || {}) as Record<string, any>
      if (doc && doc.methods && typeof doc.methods === "object") {
        _methods = Object.keys(doc.methods)
          .map((k) => coerceMethod(k, doc.methods[k]))
          .filter(Boolean) as FulfillmentMethod[]
        return _methods
      }
    } catch {
      // proovi järgmist
    }
  }
  _methods = []
  return _methods
}

/**
 * Lubatud tarneviisid korvi fulfillment_model-hulga järgi (hulga lõige).
 * modes = korvis esinevad tarnija-mudelid (nt {'dropship'} või {'dropship','stock'}).
 * Tagastab AKTIIVSED viisid, mis toetavad KÕIKI korvi mudeleid.
 * Tühi/tundmatu hulk → [] (ohutu vaikimisi — ei paku juhuslikku viisi).
 */
export function allowedMethodsForModes(modes: Set<string>): FulfillmentMethod[] {
  if (!modes || modes.size === 0) return []
  const wanted = [...modes]
  return loadFulfillmentConfig().filter(
    (m) => m.active && wanted.every((mode) => m.fulfillment_models.includes(mode as FulfillmentModel))
  )
}

/** Segakorv = rohkem kui üks eri fulfillment_model → vaja "osa eraldi pakis" teadet. */
export function cartIsMixed(modes: Set<string>): boolean {
  return modes.size > 1
}

/** Testide/regen jaoks: nulli cache. */
export function _resetFulfillmentCache(): void {
  _methods = null
}
