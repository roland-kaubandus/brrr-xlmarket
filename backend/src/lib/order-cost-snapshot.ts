/**
 * order-cost-snapshot.ts — cost_net SNAPSHOT tellimuse real (Tarmo 2026-12-23).
 *
 * ÜKS TRANSFORM, KAKS KUTSUJAT (HARD RULE #5):
 *   (a) order.placed subscriber  → uus tellimus, snapshot tellimuse-hetkel (täpne kui stored margin).
 *   (b) backfill admin-route      → vanad tellimused, forceEstimated=true → "≈ hinnanguline".
 * Sama kood → backfill ja hook ei lahkne kunagi.
 *
 * MIKS SNAPSHOT: cost_net/marginaal on seni TULETATUD kuvamisel praeguse variandi hinnast
 * (deriveCostMargin) → triivib ümber-hinnastamisel; variant kustutatud → kulu kaob. Snapshot
 * külmutab tellimuse-hetke väärtuse `xl_order_line_cost` reale (migration 023).
 *
 * ALLIKAS tellimuse-hetkel: `order_line_item.unit_price` (müügihind, KM sees, sendid — AJALOOLINE,
 * tellimuse enda rida) + `price_history.margin` (autoriteetne, kui olemas → source="stored" → TÄPNE)
 * või astme-pöördarvutus (deriveCostMargin → "derived"/"ambiguous"). cost_net EI ole tootel püsivalt
 * salvestatud → see on parim saadaolev tellimuse-hetkel, aga KÜLMUTATUD (ei triivi enam).
 *
 * SSoT taaskasutus: deriveCostMargin + getSupplierInfo + pricingRulesVersion (samad moodulid mis
 * xl-order-enrich / xl-product-lookup). Fail-loud: kutsuja püüab vea + Telegram (HARD #5).
 */
import { deriveCostMargin, marginFromCostNet, pricingRulesVersion } from "./pricing-invert.js"
import { getSupplierInfo } from "./supplier-info.js"
import { computeFeedCost } from "./feed-cost.js"

/** Minimaalne pg-klienti liides (pg.Client sobib). */
export interface PgLike {
  query(text: string, params?: unknown[]): Promise<{ rows: any[] }>
}

export interface LineInput {
  line_item_id: string
  order_id: string
  variant_id: string | null
  /** order_line_item.unit_price — müügihind sentides (KM sees). */
  sell_gross_cents: number | null
  quantity: number | null
}

export interface SnapshotResult {
  written: number
  exact: number
  estimated: number
  skipped: number
}

/**
 * Jäädvusta antud ridade cost_net/marginaal/tarnija `xl_order_line_cost`-i (UPSERT).
 * @param opts.forceEstimated kõik read märgitakse estimated=true (backfill — ei tea kas margin oli sama tellimuse-hetkel).
 * @param opts.skipExisting   juba-olemas rida jäetakse vahele (idempotent re-run); muidu UPSERT (värskenda).
 * @param opts.feedLookup     uus tellimus: otsi tarnija feed-cache'ist PÄRIS ostuhind (⤓ feed-hind, täpne).
 *                            Vanad tellimused (backfill) EI saa tellimuse-hetke feed-hinda → feedLookup=false.
 */
export async function snapshotOrderLineCost(
  pg: PgLike,
  lines: LineInput[],
  opts: { forceEstimated?: boolean; skipExisting?: boolean; feedLookup?: boolean } = {}
): Promise<SnapshotResult> {
  const result: SnapshotResult = { written: 0, exact: 0, estimated: 0, skipped: 0 }
  if (!lines.length) return result

  const version = pricingRulesVersion()

  // Variandi-andmed (metadata/external_id/sku) + viimane autoriteetne price_history.margin.
  const variantIds = [...new Set(lines.map((l) => l.variant_id).filter(Boolean))] as string[]
  const vmap = new Map<string, { sku: string | null; external_id: string | null; metadata: Record<string, any>; margin: number | null }>()
  if (variantIds.length) {
    const { rows } = await pg.query(
      `WITH latest_ph AS (
         SELECT DISTINCT ON (variant_id) variant_id, margin
         FROM price_history
         WHERE variant_id = ANY($1) AND margin IS NOT NULL
         ORDER BY variant_id, changed_at DESC
       )
       SELECT pv.id AS variant_id, pv.sku, p.external_id, p.metadata, lph.margin AS stored_margin
       FROM product_variant pv
       JOIN product p ON p.id = pv.product_id
       LEFT JOIN latest_ph lph ON lph.variant_id = pv.id
       WHERE pv.id = ANY($1)`,
      [variantIds]
    )
    for (const r of rows as any[]) {
      vmap.set(String(r.variant_id), {
        sku: r.sku ?? null,
        external_id: r.external_id ?? null,
        metadata: (r.metadata || {}) as Record<string, any>,
        margin: r.stored_margin != null ? Number(r.stored_margin) : null,
      })
    }
  }

  for (const l of lines) {
    if (opts.skipExisting) {
      const { rows } = await pg.query(`SELECT 1 FROM xl_order_line_cost WHERE line_item_id = $1`, [l.line_item_id])
      if (rows.length) {
        result.skipped++
        continue
      }
    }

    const v = l.variant_id ? vmap.get(l.variant_id) : undefined
    const supplier = v ? getSupplierInfo(v.external_id, v.metadata, v.sku) : { slug: null, name: null, sku: null, productUrl: null }
    const cm = deriveCostMargin(l.sell_gross_cents, v?.margin ?? null)

    // FEED-hind: uus tellimus → otsi tarnija feed-cache'ist PÄRIS ostuhind (⤓, täpne forward-arvutus).
    // Fail-soft: feed puudu / SKU puudu → feedCost=null → tagasiarvutus (≈). forceEstimated (backfill)
    // EI küsi feed-hinda (vana tellimuse hetkel polnud see hind teada).
    let feedCost: { feed_price_eur_cents: number; feed_cost_net_cents: number } | null = null
    if (opts.feedLookup && opts.forceEstimated !== true) {
      const upc = (v?.metadata?.vevor_upc ?? v?.metadata?.upc ?? null) as string | null
      feedCost = computeFeedCost(supplier.sku, upc, supplier.slug)
    }

    let effCostNetCents: number | null
    let effMargin: number | null
    let costSource: string
    let estimated: boolean
    if (feedCost) {
      // ⤓ feed-hind = PÄRIS ostuhind → täpne (estimated=false). Marginaal feed-cost_net'ist.
      effCostNetCents = feedCost.feed_cost_net_cents
      const mm = marginFromCostNet(l.sell_gross_cents, feedCost.feed_cost_net_cents / 100)
      effMargin = mm ? mm.margin : cm.margin
      costSource = "feed"
      estimated = false
    } else {
      // Tagasiarvutus: stored margin → täpne; derived/ambiguous/unknown → ≈ hinnang.
      effCostNetCents = cm.cost_net != null ? Math.round(cm.cost_net * 100) : null
      effMargin = cm.margin
      costSource = cm.source
      estimated = opts.forceEstimated === true || cm.source !== "stored"
    }

    await pg.query(
      `INSERT INTO xl_order_line_cost
         (line_item_id, order_id, variant_id, supplier_slug, supplier_sku,
          cost_net_cents, sell_gross_cents, quantity, margin, margin_source,
          pricing_rules_version, estimated,
          feed_price_eur_cents, feed_cost_net_cents, invoice_cost_net_cents, cost_source,
          created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16, now(), now())
       ON CONFLICT (line_item_id) DO UPDATE SET
         order_id = EXCLUDED.order_id,
         variant_id = EXCLUDED.variant_id,
         supplier_slug = EXCLUDED.supplier_slug,
         supplier_sku = EXCLUDED.supplier_sku,
         -- HANKEVOO (✓ arvelt) KAITSE: kui rida on juba arvega (invoice_cost_net_cents IS NOT NULL),
         -- snapshot-rerun EI alanda seda (cost_net/source/estimated jäävad arve-väärtuseks).
         cost_net_cents = CASE WHEN xl_order_line_cost.invoice_cost_net_cents IS NOT NULL
                               THEN xl_order_line_cost.cost_net_cents ELSE EXCLUDED.cost_net_cents END,
         sell_gross_cents = EXCLUDED.sell_gross_cents,
         quantity = EXCLUDED.quantity,
         margin = EXCLUDED.margin,
         margin_source = EXCLUDED.margin_source,
         pricing_rules_version = EXCLUDED.pricing_rules_version,
         estimated = CASE WHEN xl_order_line_cost.invoice_cost_net_cents IS NOT NULL
                          THEN false ELSE EXCLUDED.estimated END,
         feed_price_eur_cents = EXCLUDED.feed_price_eur_cents,
         feed_cost_net_cents = EXCLUDED.feed_cost_net_cents,
         -- invoice_cost_net_cents: EI kirjuta üle hankevoo väärtust snapshot-reruniga (COALESCE säilitab olemasoleva ✓).
         invoice_cost_net_cents = COALESCE(xl_order_line_cost.invoice_cost_net_cents, EXCLUDED.invoice_cost_net_cents),
         cost_source = CASE WHEN xl_order_line_cost.invoice_cost_net_cents IS NOT NULL
                            THEN 'invoice' ELSE EXCLUDED.cost_source END,
         updated_at = now()`,
      [
        l.line_item_id,
        l.order_id,
        l.variant_id,
        supplier.slug,
        supplier.sku,
        effCostNetCents,
        l.sell_gross_cents,
        l.quantity,
        effMargin,
        cm.source,
        version,
        estimated,
        feedCost ? feedCost.feed_price_eur_cents : null,
        feedCost ? feedCost.feed_cost_net_cents : null,
        null, // invoice_cost_net_cents — hankevoog täidab hiljem (✓ arvelt)
        costSource,
      ]
    )
    result.written++
    if (estimated) result.estimated++
    else result.exact++
  }

  return result
}
