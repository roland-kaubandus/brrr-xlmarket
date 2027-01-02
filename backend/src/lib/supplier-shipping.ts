/**
 * supplier-shipping — tarnija TARNETASU HINNANGU SSoT (Tarmo 2027-01-02).
 *
 * VEVOR küsib ~10 € neto tarne iga tellimuse kohta (fikseeritud, ükskõik mitu toodet). Meie katame
 * vahe ise (klient maksab ~4,99 €). See moodul annab kõigile kulu-arvestustele ÜHE tõe, kust
 * tarnetasu tuleb, + kahjumi-värava XL Admini salvestusele.
 *
 * KIHID (efektiivne tarnekulu tellimusele):
 *   1) PÄRIS arve olemas (xl_supplier_order.invoice_no + invoice_shipping_cents) → tegelik (✓).
 *   2) muidu HINNANG: XL Admin override (xl_setting key=shipping_per_order:<tarnija>) kui kehtiv,
 *      muidu yaml-vaikeväärtus (suppliers.yaml shipping_per_order_net_eur) — märk ≈.
 *   3) kumbagi pole → 0 (FAIL-SAFE: tundmatu tarnija → ei oleta tarnekulu).
 *
 * KAHJUMI-VÄRAV (Tarmo): kui tarnetasu (või astme-markup) muudetakse nii, et mõni toode jääks
 * ÜKSIKMÜÜGIL kahjumisse (toote neto-marginaal < tarnija_tarne_neto − kliendi_tarne_neto), näita
 * ENNE salvestust mitu toodet + küsi kinnitust. Neto-baas (korrektne + kaitsvam): kliendi tarnetasu
 * on KM-ga → neto = gross ÷ (1+KM). Arvutus DB-st (price_history.margin), feedi EI vaja.
 *
 * Väärtused EI ole saladused (äriparameetrid — HARD #11 ei kehti). pg Client antakse SISSE.
 */
import type { Client } from "pg"
import { getSetting } from "./xl-setting.js"
import { getSupplierShippingEstimate } from "./supplier-info.js"

export const SHIPPING_SETTING_PREFIX = "shipping_per_order:"
export function shippingSettingKey(slug: string): string {
  return `${SHIPPING_SETTING_PREFIX}${slug}`
}

/** value_text → EUR arv (≥0) või null kui vigane/tühi. */
export function parseEur(v: string | null | undefined): number | null {
  if (v == null || String(v).trim() === "") return null
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? n : null
}

export interface EffectiveShipping {
  eur: number | null // efektiivne hinnang (override kui kehtiv, muidu yaml); null = puudub
  source: "xl_setting" | "yaml_default" | "none"
  yaml_default: number | null
  stored: string | null
  stored_num: number | null
}

/**
 * Efektiivne tarnetasu HINNANG (EUR, neto). Override (xl_setting) VÕIDAB yaml-vaikeväärtuse üle.
 * EI vaata päris-arvet (see on resolveOrderSupplierShipping töö) — see on pelgalt hinnangu-allikas.
 */
export async function getEffectiveShippingEur(pg: Client, slug: string): Promise<EffectiveShipping> {
  const yaml_default = getSupplierShippingEstimate(slug)
  let stored: string | null = null
  try {
    stored = await getSetting(pg, shippingSettingKey(slug))
  } catch {
    stored = null // xl_setting tabel puudub → degrade yaml-ile
  }
  const stored_num = parseEur(stored)
  if (stored_num != null) {
    return { eur: stored_num, source: "xl_setting", yaml_default, stored, stored_num }
  }
  if (yaml_default != null) {
    return { eur: yaml_default, source: "yaml_default", yaml_default, stored, stored_num }
  }
  return { eur: null, source: "none", yaml_default, stored, stored_num }
}

export interface OrderSupplierShipping {
  shipping_cents: number // efektiivne tarnekulu sentides (KM-ta)
  estimated: boolean // true = hinnang (≈), false = päris arvelt (✓)
  source: "invoice" | "estimate" | "none"
}

/**
 * Efektiivne tarnekulu ÜHELE tellimusele ühe tarnija kohta. Päris arve (invoice_no täidetud) →
 * tegelik invoice_shipping_cents (✓). Muidu hinnang (≈) getEffectiveShippingEur-ist. Kumbagi pole → 0.
 */
export async function resolveOrderSupplierShipping(
  pg: Client,
  orderId: string,
  slug: string
): Promise<OrderSupplierShipping> {
  try {
    const { rows } = await pg.query<{ ship: string | null; has_invoice: boolean }>(
      `SELECT invoice_shipping_cents AS ship, (invoice_no IS NOT NULL) AS has_invoice
         FROM xl_supplier_order
        WHERE order_id = $1 AND supplier_slug = $2
        LIMIT 1`,
      [orderId, slug]
    )
    const r = rows[0]
    if (r && r.has_invoice) {
      return { shipping_cents: Number(r.ship || 0), estimated: false, source: "invoice" }
    }
  } catch {
    /* tabel puudub → hinnang */
  }
  const eff = await getEffectiveShippingEur(pg, slug)
  if (eff.eur != null) {
    return { shipping_cents: Math.round(eff.eur * 100), estimated: true, source: "estimate" }
  }
  return { shipping_cents: 0, estimated: false, source: "none" }
}

/**
 * Kliendi tarnetasu NETO (EUR) — madalaim aktiivne "päris" tarneviis (test-valikud välja),
 * gross ÷ (1+KM). Fallback 4,99 € (praegune "Tavaline tarne") kui ükski valik ei leitud.
 */
export async function getCustomerShippingNetEur(pg: Client, vatRatePct = 24): Promise<number> {
  const div = 1 + vatRatePct / 100
  try {
    const { rows } = await pg.query<{ amount: string }>(
      `SELECT sop.amount
         FROM shipping_option so
         JOIN shipping_option_price_set sops ON sops.shipping_option_id = so.id
         JOIN price sop ON sop.price_set_id = sops.price_set_id AND sop.currency_code = 'eur'
        WHERE lower(so.name) NOT LIKE '%test%'
        ORDER BY sop.amount ASC
        LIMIT 1`
    )
    const grossCents = rows[0]?.amount != null ? Number(rows[0].amount) : null
    if (grossCents != null && isFinite(grossCents) && grossCents >= 0) {
      return grossCents / 100 / div
    }
  } catch {
    /* fallback */
  }
  return 4.99 / div
}

export interface LossCheckResult {
  count: number // mitu toodet jääks üksikmüügil kahjumisse
  scanned: number // mitu toodet kontrolliti (avaldatud, hinna+marginaaliga)
  threshold_net_eur: number // lävi: tarnija_tarne_neto − kliendi_tarne_neto
  shipping_net_eur: number // kontrollitud tarnetasu (neto)
  customer_shipping_net_eur: number
  margin_floor_eur: number | null // madalaim toote neto-marginaal (info)
  examples: { id: string; title: string | null; margin_eur: number; gross_eur: number }[]
}

/**
 * KAHJUMI-VÄRAV: mitu AVALDATUD toodet jääks ÜKSIKMÜÜGIL kahjumisse antud tarnetasu juures.
 * Loss kui toote neto-marginaal < (tarnija_tarne_neto − kliendi_tarne_neto).
 * Neto-marginaal = (hind_bruto ÷ (1+KM)) × marginaal-fraktsioon (price_history.margin, autoriteetne).
 * Katab KOGU avaldatud kataloogi (praegu kõik VEVOR; tarnija-filtrit DB-s ei ole — metadata-põhine
 * tuletus ei mappi SQL-i puhtalt; ühe-tarnija faasis kataloogi-ülene = sama tulemus kui report).
 */
export async function countLossAtShipping(
  pg: Client,
  opts: { shippingEur: number; customerShippingNetEur?: number; vatRatePct?: number; examples?: number }
): Promise<LossCheckResult> {
  const vatRatePct = opts.vatRatePct ?? 24
  const customer =
    opts.customerShippingNetEur != null ? opts.customerShippingNetEur : await getCustomerShippingNetEur(pg, vatRatePct)
  const threshold = opts.shippingEur - customer
  const exampleN = Math.min(Math.max(opts.examples ?? 10, 0), 50)

  // Üks CTE: toote neto-marginaal; COUNT < lävi + floor + alumised näited.
  const aggQ = `
    WITH m AS (
      SELECT p.id,
             pr.amount AS gross_cents,
             (SELECT margin FROM price_history ph WHERE ph.variant_id = pv.id ORDER BY changed_at DESC LIMIT 1) AS mf
      FROM product p
      JOIN product_variant pv ON pv.product_id = p.id
      JOIN product_variant_price_set pvps ON pvps.variant_id = pv.id
      JOIN price pr ON pr.price_set_id = pvps.price_set_id AND pr.currency_code = 'eur'
      WHERE p.status = 'published'
    ), e AS (
      SELECT id, (gross_cents / 100.0 / (1 + $1::numeric / 100)) * mf AS margin_eur,
             gross_cents / 100.0 AS gross_eur
      FROM m WHERE mf IS NOT NULL
    )
    SELECT COUNT(*) AS scanned,
           SUM(CASE WHEN margin_eur < $2::numeric THEN 1 ELSE 0 END) AS loss_count,
           MIN(margin_eur) AS floor
    FROM e`
  const agg = await pg.query<{ scanned: string; loss_count: string; floor: string | null }>(aggQ, [
    vatRatePct,
    threshold,
  ])
  const row = agg.rows[0] || ({} as any)
  const count = Number(row.loss_count || 0)
  const scanned = Number(row.scanned || 0)
  const margin_floor_eur = row.floor != null ? Math.round(Number(row.floor) * 100) / 100 : null

  let examples: LossCheckResult["examples"] = []
  if (count > 0 && exampleN > 0) {
    const exQ = `
      WITH m AS (
        SELECT p.id,
               pr.amount AS gross_cents,
               (SELECT margin FROM price_history ph WHERE ph.variant_id = pv.id ORDER BY changed_at DESC LIMIT 1) AS mf,
               COALESCE(p.metadata->>'title_et', p.title) AS title
        FROM product p
        JOIN product_variant pv ON pv.product_id = p.id
        JOIN product_variant_price_set pvps ON pvps.variant_id = pv.id
        JOIN price pr ON pr.price_set_id = pvps.price_set_id AND pr.currency_code = 'eur'
        WHERE p.status = 'published'
      ), e AS (
        SELECT id, title, (gross_cents / 100.0 / (1 + $1::numeric / 100)) * mf AS margin_eur,
               gross_cents / 100.0 AS gross_eur
        FROM m WHERE mf IS NOT NULL
      )
      SELECT id, title, margin_eur, gross_eur FROM e
      WHERE margin_eur < $2::numeric
      ORDER BY margin_eur ASC
      LIMIT $3`
    const ex = await pg.query<{ id: string; title: string | null; margin_eur: string; gross_eur: string }>(exQ, [
      vatRatePct,
      threshold,
      exampleN,
    ])
    examples = ex.rows.map((r) => ({
      id: r.id,
      title: r.title,
      margin_eur: Math.round(Number(r.margin_eur) * 100) / 100,
      gross_eur: Math.round(Number(r.gross_eur) * 100) / 100,
    }))
  }

  return {
    count,
    scanned,
    threshold_net_eur: Math.round(threshold * 100) / 100,
    shipping_net_eur: Math.round(opts.shippingEur * 100) / 100,
    customer_shipping_net_eur: Math.round(customer * 100) / 100,
    margin_floor_eur,
    examples,
  }
}
