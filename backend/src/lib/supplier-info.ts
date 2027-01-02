/**
 * backend/src/lib/supplier-info.ts — B.4: TARNIJA tuletus (bränd-agnostiline).
 *
 * HARD RULE #5: EI kõvakodeeri "vevor"-it. Tarnija tuletatakse signaalidest
 * (external_id prefiks → metadata.supplier_slug → metadata.brand → SKU-prefiks).
 * Tundmatu → null (EI oleta tarnijat). Nimi + tootelehe-link-muster loetakse
 * config/suppliers.yaml-ist (SSoT); uus tarnija = YAML-plokk, 0 koodimuudatust.
 */
import { readFileSync } from "fs"
import { resolve } from "path"
import yaml from "js-yaml"

export interface SupplierInfo {
  slug: string | null
  name: string | null
  sku: string | null // tarnija SKU (= variandi SKU)
  productUrl: string | null // link tarnija tootelehele
}

interface SupplierRow {
  name?: string
  active?: boolean
  source_vat_rate?: number
  discount_value?: number
  fulfillment_model?: string // dropship | stock | mixed
  shipping_model?: string // per_order | per_batch | included
  default_location?: string | null
  return_url_template?: string | null
  vat_id?: string | null // TARNIJA ENDA KMKR (mitte meie oma; meie KMKR = getCompanyInfo)
  reverse_charge?: boolean // ostuarve 0% pöördmaksustamine (intra-EU B2B)
  shipping_per_order_net_eur?: number | null // tarnetasu hinnang (EUR, neto) tellimuse kohta; null → puudub
}

export type FulfillmentModel = "dropship" | "stock" | "mixed"

let _suppliers: Record<string, SupplierRow> | null = null
let _defaults: SupplierRow | null = null

function loadSuppliers(): Record<string, SupplierRow> {
  if (_suppliers) return _suppliers
  const candidates = [
    process.env.SUPPLIERS_PATH,
    // (1) Elav root-yaml (host + dev) — muudatus jõustub ilma regen'ita.
    resolve(process.cwd(), "config/suppliers.yaml"),
    resolve(process.cwd(), "../config/suppliers.yaml"),
    "/app/config/suppliers.yaml",
    // (2) Generated yaml (konteiner: yaml-ist tuletatud, SAMA allikas, COPY'tud build-kontekstist).
    // medusa build viskab .json ära, säilitab .yaml → vorming = yaml (vt scripts/gen-suppliers-fallback.mjs).
    resolve(process.cwd(), "src/data/suppliers.generated.yaml"), // konteiner: /app/src/data/
    resolve(process.cwd(), "backend/src/data/suppliers.generated.yaml"), // host repo-juur
    "/app/src/data/suppliers.generated.yaml",
  ].filter(Boolean) as string[]
  for (const p of candidates) {
    try {
      const doc = (yaml.load(readFileSync(p, "utf8")) || {}) as Record<string, any>
      if (doc && doc.suppliers && typeof doc.suppliers === "object") {
        _suppliers = doc.suppliers as Record<string, SupplierRow>
        _defaults = (doc.defaults && typeof doc.defaults === "object" ? doc.defaults : {}) as SupplierRow
        return _suppliers
      }
    } catch {
      // proovi järgmist
    }
  }
  _suppliers = {}
  return _suppliers
}

/** Normaliseeri brändinimi slug'iks (VEVOR → vevor). */
function brandToSlug(brand: string): string {
  return brand
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

/** Tuleta tarnija slug signaalidest; tundmatu → null (ei oleta). */
export function deriveSupplierSlug(externalId: string | null | undefined, metadata: Record<string, any>): string | null {
  const ext = String(externalId || "").trim()
  if (ext.includes(":")) {
    const pre = ext.split(":")[0].trim().toLowerCase()
    if (pre) return pre
  }
  const metaSlug = String(metadata?.supplier_slug || "").trim().toLowerCase()
  if (metaSlug) return metaSlug
  const brand = String(metadata?.brand || metadata?.brand_name || "").trim()
  if (brand) return brandToSlug(brand)
  const sku = String(metadata?.vevor_sku || "").trim().toUpperCase()
  if (sku.startsWith("PM-")) return "powermat"
  if (sku.startsWith("VV-")) return "vevor"
  // VEVOR-signaalid metadata-s (vevor_product_type/upc) → vevor, ILMA brändita.
  if (metadata?.vevor_product_type || metadata?.vevor_upc || metadata?.vevor_link) return "vevor"
  return null
}

export function getSupplierInfo(
  externalId: string | null | undefined,
  metadata: Record<string, any>,
  variantSku: string | null | undefined
): SupplierInfo {
  const slug = deriveSupplierSlug(externalId, metadata)
  const suppliers = loadSuppliers()
  const name = slug ? suppliers[slug]?.name || slug.toUpperCase() : null
  const sku = (variantSku || metadata?.vevor_sku || null) as string | null
  // Tootelehe-link: per-tarnija muster + praegune vevor_link.
  const productUrl =
    (slug && typeof metadata?.[`${slug}_link`] === "string" && metadata[`${slug}_link`]) ||
    (typeof metadata?.supplier_url === "string" && metadata.supplier_url) ||
    (typeof metadata?.vevor_link === "string" && metadata.vevor_link) ||
    null
  return { slug, name, sku, productUrl }
}

export interface SupplierPricing {
  source_vat_rate: number
  discount_value: number
}

/**
 * Tarnija hinnastamis-parameetrid (feed-cost.ts kasutab feed-hinnast cost_net arvutuseks).
 * Loeb suppliers.generated.yaml-ist (source_vat_rate + discount_value, juba defaults-iga merge'itud
 * generaatoris). Tundmatu tarnija / väli puudu → null (EI oleta — feed-cost jätab cost_net arvutamata).
 */
export function getSupplierPricing(slug: string | null | undefined): SupplierPricing | null {
  if (!slug) return null
  const row = loadSuppliers()[slug]
  if (!row) return null
  const svr = row.source_vat_rate
  const disc = row.discount_value
  if (typeof svr !== "number" || !isFinite(svr) || svr < 0) return null
  if (typeof disc !== "number" || !isFinite(disc) || disc < 0 || disc >= 1) return null
  return { source_vat_rate: svr, discount_value: disc }
}

/**
 * Tarnija tarnetasu HINNANG (EUR, neto) tellimuse kohta — yaml-VAIKEVÄÄRTUS (SSoT suppliers.yaml).
 * Merge'ib `defaults` üle. Tundmatu tarnija / puuduv / vigane väli → null (FAIL-SAFE: EI oleta
 * tarnekulu → tellimuse-marginaal arvestatakse ilma). XL Admin override (xl_setting) VÕIDAB selle
 * üle — vt lib/supplier-shipping.ts#getEffectiveShippingEur (see loeb ainult yaml-vaikeväärtuse).
 */
export function getSupplierShippingEstimate(slug: string | null | undefined): number | null {
  if (!slug) return null
  const row = loadSuppliers()[slug]
  if (!row) return null
  const d = _defaults || {}
  const raw = row.shipping_per_order_net_eur ?? d.shipping_per_order_net_eur ?? null
  if (typeof raw !== "number" || !isFinite(raw) || raw < 0) return null
  return raw
}

export interface SupplierFulfillment {
  fulfillment_model: FulfillmentModel
  shipping_model: string
  default_location: string | null
  name: string
  return_url_template: string | null
}

const VALID_MODELS: ReadonlySet<string> = new Set(["dropship", "stock", "mixed"])

/**
 * Tarnija täitmis-profiil (moodul 6 kasutab: mis tarneviisid lubatud).
 * Merge'ib `defaults` üle (puuduv väli tarnijal → defaults). Tundmatu tarnija → null.
 * fulfillment_model vigane/puudu → FAIL-SAFE 'dropship' (konservatiivseim: ainult kuller, ei automaati).
 * Põhjus (HARD RULE #6 ohutu vaikimisi): kui mudel on teadmata, EI tohi avada pakiautomaati
 * tootele, mida tegelikult saadab tarnija otse kulleriga.
 */
export function getSupplierFulfillment(slug: string | null | undefined): SupplierFulfillment | null {
  if (!slug) return null
  const row = loadSuppliers()[slug]
  if (!row) return null
  const d = _defaults || {}
  const rawModel = String(row.fulfillment_model ?? d.fulfillment_model ?? "dropship").trim().toLowerCase()
  const fulfillment_model = (VALID_MODELS.has(rawModel) ? rawModel : "dropship") as FulfillmentModel
  const shipping_model = String(row.shipping_model ?? d.shipping_model ?? "per_order").trim()
  const default_location = (row.default_location ?? d.default_location ?? null) as string | null
  const name = row.name || slug.toUpperCase()
  const return_url_template = (row.return_url_template ?? null) as string | null
  return { fulfillment_model, shipping_model, default_location, name, return_url_template }
}

export interface SupplierTax {
  vat_id: string | null
  reverse_charge: boolean
}

/**
 * Tarnija KM-profiil (moodul 3 ostuarve kasutab: pöördmaksustamise märge + KMKR).
 * Merge'ib `defaults` üle. Tundmatu tarnija → null. reverse_charge FAIL-SAFE false
 * (konservatiivseim: EI oleta 0% pöördmaksustamist, kui tarnijal pole seda märgitud).
 * Tarnija-agnostiline (HARD #5/#14): uus tarnija = YAML vat_id/reverse_charge, 0 koodimuudatust.
 */
export function getSupplierTax(slug: string | null | undefined): SupplierTax | null {
  if (!slug) return null
  const row = loadSuppliers()[slug]
  if (!row) return null
  const d = _defaults || {}
  const vat_id = (typeof row.vat_id === "string" && row.vat_id.trim()
    ? row.vat_id.trim()
    : typeof d.vat_id === "string" && d.vat_id.trim()
      ? d.vat_id.trim()
      : null) as string | null
  const reverse_charge = row.reverse_charge === true || (row.reverse_charge == null && d.reverse_charge === true)
  return { vat_id, reverse_charge }
}

/**
 * Tarnija-tagastuse link (Moodul 5): kuhu admin läheb tarnija-kontos tagastust/garantiid esitama.
 * Loeb `return_url_template` (SSoT suppliers.yaml, tarnija-agnostiline — HARD #5). Tundmatu tarnija
 * või puuduv/tühi template → null (XL Admin kuvab juhise ilma lingita; ei oleta URL-i).
 * Valikuline `{supplier_order_no}` asendus (nt VEVOR: tagastus käib tellimuse alt kontos).
 */
export function getSupplierReturnUrl(
  slug: string | null | undefined,
  supplierOrderNo?: string | null
): string | null {
  if (!slug) return null
  const row = loadSuppliers()[slug]
  if (!row) return null
  const d = _defaults || {}
  const tmpl = (typeof row.return_url_template === "string" && row.return_url_template.trim()
    ? row.return_url_template.trim()
    : typeof d.return_url_template === "string" && d.return_url_template.trim()
      ? d.return_url_template.trim()
      : null) as string | null
  if (!tmpl) return null
  const ordNo = (supplierOrderNo || "").trim()
  return tmpl.replace(/\{supplier_order_no\}/g, encodeURIComponent(ordNo))
}

/** Kõik tarnijad (slug + profiil). Moodul 1 kasutab (grupeerimine tarnija kaupa). */
export function listSuppliers(): Array<{ slug: string; name: string; active: boolean; fulfillment: SupplierFulfillment }> {
  const all = loadSuppliers()
  return Object.keys(all).map((slug) => {
    const row = all[slug]
    const fulfillment = getSupplierFulfillment(slug)!
    return {
      slug,
      name: row.name || slug.toUpperCase(),
      active: row.active !== false,
      fulfillment,
    }
  })
}
