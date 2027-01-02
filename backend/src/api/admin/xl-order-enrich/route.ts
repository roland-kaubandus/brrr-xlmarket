/**
 * /admin/xl-order-enrich — B.6 samm 2: tellimuse ridade TARNIJA/KULU/MARGINAAL rikastus.
 *
 * POST { variant_ids: string[] }  (max 200)
 *   → { ok, enrich: { [variant_id]: {
 *         supplier:{slug,name}, supplier_sku, supplier_url, ean,
 *         sell_gross, cost_net, margin, margin_source } } }
 *
 * Taaskasutab B.4 SSoT-i: getSupplierInfo (bränd-agnostiline) + deriveCostMargin
 * (price_history.margin autoriteetne → muidu pöördarvutus). SAMA loogika kui
 * /admin/xl-product-lookup — üks tõde (HARD RULE #5), ainult eri sisend (variant_id'd).
 *
 * AINULT LUGEMINE. Auth: teenuskonto (actor_id nõutav).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { deriveCostMargin, marginFromCostNet } from "../../../lib/pricing-invert.js"
import { getSupplierInfo } from "../../../lib/supplier-info.js"
import { shopCurrency, shopVatRate } from "../../../lib/site-profile.js"
import { resolveOrderSupplierShipping } from "../../../lib/supplier-shipping.js"

function makeClient(): Client {
  if (process.env.DATABASE_URL) return new Client({ connectionString: process.env.DATABASE_URL })
  return new Client({
    host: process.env.PGHOST || "localhost",
    port: Number(process.env.PGPORT) || 5435,
    user: process.env.PGUSER || "xlmarket",
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || "xlmarket",
  })
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  const actor = (req as any).auth_context?.actor_id
  if (!actor) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const body = (req.body || {}) as { variant_ids?: unknown; order_id?: unknown }
  const ids = Array.isArray(body.variant_ids)
    ? [...new Set(body.variant_ids.map((v) => String(v)).filter(Boolean))].slice(0, 200)
    : []
  // order_id valikuline: kui antud, EELISTA külmutatud snapshot'i (xl_order_line_cost) tuletusele
  // (Tarmo 2026-12-23 — kulu/marginaal ei triivi ümber-hinnastamisel).
  const orderId = typeof body.order_id === "string" && body.order_id.trim() ? body.order_id.trim() : null
  if (!ids.length) {
    res.json({ ok: true, enrich: {} })
    return
  }

  const c = makeClient()
  await c.connect()
  try {
    const { rows } = await c.query(
      `WITH latest_ph AS (
         SELECT DISTINCT ON (variant_id) variant_id, margin, amount
         FROM price_history WHERE variant_id = ANY($1) ORDER BY variant_id, changed_at DESC
       )
       SELECT pv.id AS variant_id, pv.sku,
              p.external_id, p.metadata,
              pr.amount AS price_amount,
              lph.margin AS stored_margin
       FROM product_variant pv
       JOIN product p ON p.id = pv.product_id
       LEFT JOIN product_variant_price_set pvps ON pvps.variant_id = pv.id
       LEFT JOIN price pr ON pr.price_set_id = pvps.price_set_id AND pr.currency_code = $2
       LEFT JOIN latest_ph lph ON lph.variant_id = pv.id
       WHERE pv.id = ANY($1)`,
      [ids, shopCurrency()]
    )

    const enrich: Record<string, unknown> = {}
    for (const r of rows as any[]) {
      const metadata = (r.metadata || {}) as Record<string, any>
      const supplier = getSupplierInfo(r.external_id, metadata, r.sku)
      const cm = deriveCostMargin(
        r.price_amount != null ? Number(r.price_amount) : null,
        r.stored_margin != null ? Number(r.stored_margin) : null
      )
      enrich[r.variant_id] = {
        supplier: { slug: supplier.slug, name: supplier.name },
        supplier_sku: supplier.sku,
        supplier_url: supplier.productUrl,
        // ET nimi, mida klient poes näeb (SSoT getProductTitle: title_et → title_en_clean → raw).
        // Admin kuvab selle; originaal (order_line_item.title) jääb hõljukisse (HARD #14 / Tarmo 2026-12-23).
        title_et: (metadata.title_et as string) || null,
        title_en_clean: (metadata.title_en_clean as string) || null,
        ean: (metadata.vevor_upc as string) || null,
        sell_gross: r.price_amount != null ? Number(r.price_amount) / 100 : null,
        cost_net: cm.cost_net,
        margin: cm.margin,
        margin_source: cm.source,
        estimated: cm.source !== "stored",
        snapshot: false,
      }
    }

    // SNAPSHOT-OVERLAY: kui order_id antud, kata kulu/marginaal külmutatud snapshot'iga (kui olemas).
    // Snapshot = tellimuse-hetke väärtus → ei triivi. cost_source määrab kuvamise märgi:
    //   invoice → ✓ arvelt · feed → ⤓ feed-hind · muu (stored/derived/…) → ≈ hinnang.
    if (orderId) {
      try {
        const { rows: snap } = await c.query(
          `SELECT variant_id, cost_net_cents, sell_gross_cents, margin, estimated,
                  feed_price_eur_cents, feed_cost_net_cents, invoice_cost_net_cents, cost_source
           FROM xl_order_line_cost
           WHERE order_id = $1 AND variant_id IS NOT NULL`,
          [orderId]
        )
        for (const s of snap as any[]) {
          const vid = String(s.variant_id)
          const base = (enrich[vid] as Record<string, unknown>) || {}
          const costSource = (s.cost_source as string) || (s.estimated ? "derived" : "stored")
          const costNet = s.cost_net_cents != null ? Number(s.cost_net_cents) / 100 : null
          // ÜKS ARVUTUS (Tarmo 2026-12-27, BUG 1): marginaal tuletatakse ALATI sama kulu järgi,
          // mis ekraanil (costNet). Arve-apportion uuendab cost_net_cents + cost_source='invoice',
          // AGA jättis salvestatud `margin`-veeru vana feed-väärtuse peale → kuvas vana marginaali.
          // Fix: arvuta marginFromCostNet(sell_gross, costNet) → marginaal klapib kuvatava kuluga.
          // Fallback: kui gross/cost puudu (ei saa arvutada), jää salvestatud marginaali juurde.
          const grossCents =
            s.sell_gross_cents != null
              ? Number(s.sell_gross_cents)
              : base.sell_gross != null
                ? Math.round(Number(base.sell_gross) * 100)
                : null
          const recomputed = marginFromCostNet(grossCents, costNet)
          const margin = recomputed ? recomputed.margin : s.margin != null ? Number(s.margin) : null
          enrich[vid] = {
            ...base,
            cost_net: costNet,
            margin,
            margin_source: s.estimated ? "snapshot≈" : "snapshot",
            estimated: s.estimated === true,
            snapshot: true,
            // Uued väljad (migration 024): päritolu + feed/arve tõend.
            cost_source: costSource, // invoice | feed | stored | derived | ambiguous | unknown
            feed_price_eur: s.feed_price_eur_cents != null ? Number(s.feed_price_eur_cents) / 100 : null,
            feed_cost_net: s.feed_cost_net_cents != null ? Number(s.feed_cost_net_cents) / 100 : null,
            invoice_cost_net: s.invoice_cost_net_cents != null ? Number(s.invoice_cost_net_cents) / 100 : null,
          }
        }
      } catch {
        /* snapshot-tabel puudub (migration 023/024 jooksmata) → jää tuletuse juurde */
      }
    }

    // TELLIMUSE-TASAND (Tarmo 2027-01-02): tarnija tarnekulu (✓ arve / ≈ hinnang) + ridade neto-marginaal
    // → klient kuvab "Tellimuse marginaal (tarnega)". Neto-marginaal = Σ (sell_net − cost_net) × kogus,
    // tarnija tarnekulu = resolveOrderSupplierShipping per tarnija (arve kui olemas, muidu hinnang).
    let order: {
      vat_rate: number
      lines_net_margin_cents: number
      supplier_shipping_cents: number
      supplier_shipping_estimated: boolean
      supplier_shipping_source: "invoice" | "estimate" | "mixed" | "none"
      supplier_shipping_per_supplier: { slug: string; cents: number; estimated: boolean; source: string }[]
    } | null = null
    if (orderId) {
      try {
        const { rows: lines } = await c.query(
          `SELECT supplier_slug, sell_gross_cents, cost_net_cents, quantity
             FROM xl_order_line_cost WHERE order_id = $1`,
          [orderId]
        )
        const vat = shopVatRate()
        let linesNet = 0
        const suppliers = new Set<string>()
        for (const l of lines as any[]) {
          const qty = Number(l.quantity || 1)
          const gross = l.sell_gross_cents != null ? Number(l.sell_gross_cents) : 0
          const cost = l.cost_net_cents != null ? Number(l.cost_net_cents) : 0
          linesNet += (Math.round(gross / (1 + vat / 100)) - cost) * qty
          if (l.supplier_slug) suppliers.add(String(l.supplier_slug))
        }
        const perSupplier: { slug: string; cents: number; estimated: boolean; source: string }[] = []
        let shipCents = 0
        let anyEstimate = false
        let anyInvoice = false
        for (const slug of suppliers) {
          const s = await resolveOrderSupplierShipping(c, orderId, slug)
          perSupplier.push({ slug, cents: s.shipping_cents, estimated: s.estimated, source: s.source })
          shipCents += s.shipping_cents
          if (s.source === "estimate") anyEstimate = true
          if (s.source === "invoice") anyInvoice = true
        }
        const source: "invoice" | "estimate" | "mixed" | "none" =
          anyInvoice && anyEstimate ? "mixed" : anyInvoice ? "invoice" : anyEstimate ? "estimate" : "none"
        order = {
          vat_rate: vat,
          lines_net_margin_cents: linesNet,
          supplier_shipping_cents: shipCents,
          supplier_shipping_estimated: anyEstimate,
          supplier_shipping_source: source,
          supplier_shipping_per_supplier: perSupplier,
        }
      } catch {
        order = null // xl_order_line_cost puudub → jäta tellimuse-plokk ära (ridade rikastus jääb kehtima)
      }
    }

    res.json({ ok: true, enrich, order })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "enrich failed" })
  } finally {
    await c.end()
  }
}
