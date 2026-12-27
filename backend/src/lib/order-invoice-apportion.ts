/**
 * order-invoice-apportion.ts — Moodul 3: tarnija OSTUARVE jaotus ridadele (Tarmo 2026-12-26).
 *
 * ÜKS TRANSFORM (HARD RULE #5): tarnija arve TOODETE neto-summa (KM-ta) jaotatakse selle
 * (order, supplier) ridadele `xl_order_line_cost.invoice_cost_net_cents`-i → cost_source='invoice'
 * ("✓ arvelt", estimated=false). Üks funktsioon, kutsub route (POST) — tulevikus ka auto-hankevoog.
 *
 * JAOTUS: kaal rea kohta = (feed_cost_net_cents ?? cost_net_cents ?? 1) × kogus. invoiceNetCents
 * jaotatakse kaalu järgi rea-KOGUSUMMADEKS; VIIMANE rida neelab ümardus-jäägi → Σ(rea-kogusumma) ==
 * invoiceNetCents TÄPSELT. Salvestus on PER-ÜHIK (cost_net_cents on per-ühik, aruanne korrutab × qty):
 * per-ühik = round(rea-kogusumma / kogus). Per-ühiku täisarv-ümardus → Σ(per-ühik×qty) võib arvest
 * paari sendi hälbida (täisarv-per-ühik ei esinda iga summat täpselt) — arve SSoT (invoice_net_cents)
 * jääb xl_supplier_order-isse täpsena; rea-hälve on COGS-aruandele tähtsusetu.
 *
 * TARNE (invoice_shipping_cents) EI jaotata toote-cost_net-i (VEVOR tarne on eraldi — vt suppliers.yaml);
 * salvestatakse xl_supplier_order-i tasandil (moodul 8 raamatupidamine).
 *
 * MARGINAAL (Tarmo 2026-12-27, BUG 1): "arve salvestamisel ümber" — iga rea `margin` arvutatakse
 * UUE cost_net-i järgi (marginFromCostNet SSoT), et DB-s salvestatud marginaal klapiks kuvatava
 * kuluga. Enrich-route arvutab samuti kuvamisel (kaksikkaitse), aga ümber-arvutus siin hoiab
 * DB-tõe õigena ka teistele lugejatele (aruanne recompute'ib kulust → sõltumatu).
 */

import { marginFromCostNet } from "./pricing-invert.js"

/** Minimaalne pg-klienti liides (pg.Client sobib). Kutsuja haldab transaktsiooni. */
export interface PgLike {
  query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }>
}

export interface ApportionLine {
  line_item_id: string
  quantity: number
  line_total_cents: number // selle rea arve-osa (kõik ühikud kokku)
  unit_cost_net_cents: number // per-ühik (salvestatud cost_net_cents + invoice_cost_net_cents)
}

export interface ApportionResult {
  lines_updated: number
  invoice_net_cents: number
  allocated_total_cents: number // Σ(line_total_cents) — peab == invoice_net_cents
  lines: ApportionLine[]
}

/**
 * Jaota tarnija arve toodete neto (sentides) selle (order, supplier) ridadele ja UPDATE
 * xl_order_line_cost. EI loo uusi ridu — snapshot (order.placed) lõi need juba. 0 rida → viga.
 */
export async function apportionSupplierInvoice(
  pg: PgLike,
  orderId: string,
  supplierSlug: string,
  invoiceNetCents: number
): Promise<ApportionResult> {
  if (!Number.isInteger(invoiceNetCents) || invoiceNetCents < 0) {
    throw new Error(`invoiceNetCents peab olema mittenegatiivne täisarv (sendid), sai: ${invoiceNetCents}`)
  }

  const { rows } = await pg.query(
    `SELECT line_item_id,
            COALESCE(quantity, 1)                                  AS quantity,
            COALESCE(feed_cost_net_cents, cost_net_cents, 0)       AS weight_unit,
            sell_gross_cents                                       AS sell_gross_cents
       FROM xl_order_line_cost
      WHERE order_id = $1 AND supplier_slug = $2
      ORDER BY line_item_id`,
    [orderId, supplierSlug]
  )
  if (!rows.length) {
    throw new Error(`ükski kulurida ei leitud (order=${orderId}, supplier=${supplierSlug}) — kas snapshot on jooksnud?`)
  }

  const items = rows.map((r) => {
    const quantity = Math.max(1, Number(r.quantity) || 1)
    const weightUnit = Math.max(0, Number(r.weight_unit) || 0)
    return {
      line_item_id: String(r.line_item_id),
      quantity,
      weight: weightUnit * quantity,
      sell_gross_cents: r.sell_gross_cents != null ? Number(r.sell_gross_cents) : null,
    }
  })

  // Kaalu-summa; kui kõik 0 (feed/cost puudu) → jaota koguse järgi (vähemalt kogus=kaal).
  let totalWeight = items.reduce((s, it) => s + it.weight, 0)
  if (totalWeight <= 0) {
    for (const it of items) it.weight = it.quantity
    totalWeight = items.reduce((s, it) => s + it.weight, 0)
  }

  // Jaotus rea-KOGUSUMMADEKS; viimane rida neelab jäägi → Σ == invoiceNetCents täpselt.
  const lineTotals: number[] = []
  let allocated = 0
  for (let i = 0; i < items.length; i++) {
    if (i === items.length - 1) {
      lineTotals.push(invoiceNetCents - allocated)
    } else {
      const share = Math.round((invoiceNetCents * items[i].weight) / totalWeight)
      lineTotals.push(share)
      allocated += share
    }
  }

  const outLines: ApportionLine[] = []
  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    const lineTotal = lineTotals[i]
    const unitCost = Math.round(lineTotal / it.quantity)
    // Marginaal ümber UUE kulu järgi (BUG 1 — "arve salvestamisel ümber"). marginFromCostNet
    // tagastab null kui gross/cost puudu → jäta margin muutmata (COALESCE EXCLUDED/old pole vaja:
    // kirjutame ainult kui arvutatav). sell_gross_cents on bruto (KM sees), unitCost per-ühik neto.
    const rec = marginFromCostNet(it.sell_gross_cents, unitCost / 100)
    if (rec) {
      await pg.query(
        `UPDATE xl_order_line_cost
            SET invoice_cost_net_cents = $3,
                cost_net_cents         = $3,
                margin                 = $4,
                cost_source            = 'invoice',
                estimated              = false,
                updated_at             = now()
          WHERE line_item_id = $1 AND order_id = $2`,
        [it.line_item_id, orderId, unitCost, rec.margin]
      )
    } else {
      await pg.query(
        `UPDATE xl_order_line_cost
            SET invoice_cost_net_cents = $3,
                cost_net_cents         = $3,
                cost_source            = 'invoice',
                estimated              = false,
                updated_at             = now()
          WHERE line_item_id = $1 AND order_id = $2`,
        [it.line_item_id, orderId, unitCost]
      )
    }
    outLines.push({
      line_item_id: it.line_item_id,
      quantity: it.quantity,
      line_total_cents: lineTotal,
      unit_cost_net_cents: unitCost,
    })
  }

  return {
    lines_updated: outLines.length,
    invoice_net_cents: invoiceNetCents,
    allocated_total_cents: lineTotals.reduce((s, v) => s + v, 0),
    lines: outLines,
  }
}
