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
  /** Medusa shipping_option nime-vasted (nime-fallback, kui metadata.fulfillment_key puudub). */
  medusa_option_names: string[]
  active: boolean
}

let _methods: FulfillmentMethod[] | null = null
// Oma-lao tarnehind KUVA-only placeholder (Tarmo 2d — "placeholder config kuni Montonio").
// Montonio liitub hiljem → päris Medusa own shipping_option asendab (eelistus Medusa > config),
// 0 marsruudiloogika koodimuudatust (HARD #14). null = määramata (kuva "täpsustub").
let _ownPlaceholderCents: number | null = null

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
    medusa_option_names: Array.isArray(raw.medusa_option_names)
      ? raw.medusa_option_names.map((n: any) => String(n).trim()).filter(Boolean)
      : [],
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
        const ph = Number(doc.own_warehouse_placeholder_shipping_cents)
        _ownPlaceholderCents = Number.isFinite(ph) && ph >= 0 ? Math.round(ph) : null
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

export interface ShippingOptionLike {
  id?: string
  name?: string | null
  metadata?: Record<string, any> | null
}

/**
 * Leia Medusa shipping_option → meie tarneviisi võti (method.key).
 * Järjekord: (1) metadata.fulfillment_key (täpne võti), (2) nime-vaste medusa_option_names'ist.
 * Leidmata → null (tundmatu — fail-open loogika otsustab).
 */
export function methodKeyForShippingOption(
  opt: ShippingOptionLike,
  methods: FulfillmentMethod[] = loadFulfillmentConfig()
): string | null {
  const metaKey = String(opt?.metadata?.fulfillment_key || "").trim()
  if (metaKey) {
    const byMeta = methods.find((m) => m.key === metaKey || m.option_key === metaKey)
    if (byMeta) return byMeta.key
  }
  const name = String(opt?.name || "").trim().toLowerCase()
  if (name) {
    const byName = methods.find((m) =>
      m.medusa_option_names.some((n) => n.toLowerCase() === name)
    )
    if (byName) return byName.key
  }
  return null
}

/**
 * Filtreeri Medusa shipping_option'id korvi fulfillment_model-hulga järgi.
 * - lubatud method.key'd = allowedMethodsForModes(modes)
 * - option jääb alles, kui ta map'ib lubatud method'ile
 * - FAIL-OPEN: kui filter jätab 0 alles AGA toore nimekiri polnud tühi → tagasta KÕIK
 *   (ei blokeeri kunagi kassat; HARD RULE #6 ohutu vaikimisi kassa jaoks = ära takista ostu)
 */
export function filterShippingOptions<T extends ShippingOptionLike>(
  options: T[],
  modes: Set<string>
): { options: T[]; failOpen: boolean } {
  if (!Array.isArray(options) || options.length === 0) {
    return { options: [], failOpen: false }
  }
  const methods = loadFulfillmentConfig()
  const allowedKeys = new Set(allowedMethodsForModes(modes).map((m) => m.key))
  const kept = options.filter((opt) => {
    const k = methodKeyForShippingOption(opt, methods)
    return k !== null && allowedKeys.has(k)
  })
  if (kept.length === 0) {
    return { options, failOpen: true }
  }
  return { options: kept, failOpen: false }
}

/**
 * Oma-lao tarnehind KUVA-only placeholder sentides (Tarmo 2d). Loeb configist
 * (own_warehouse_placeholder_shipping_cents). null = määramata → kassa kuvab "täpsustub".
 * NB: päris oma-lao hind tuleb Montonio-faasis Medusa own shipping_option'ist (eelistus Medusa).
 */
export function ownWarehousePlaceholderShippingCents(): number | null {
  loadFulfillmentConfig()
  return _ownPlaceholderCents
}

/** Testide/regen jaoks: nulli cache. */
export function _resetFulfillmentCache(): void {
  _methods = null
  _ownPlaceholderCents = null
}
