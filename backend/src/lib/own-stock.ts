/**
 * own-stock.ts — Oma laoseis ENNE dropshippi (Järk 2c SSoT).
 *
 * Reegel (Tarmo): toode oma laos JA tarnija-feedis → müük LAOST (oma ladu enne dropshippi);
 * tarnija lõpetab toote (feed-churn) → jääb müüki kuni oma laoseis > 0; laoseis 0 → tagasi
 * dropship/tellimisel või eemaldub. See moodul on AINUS koht, kus "oma enne dropshippi"
 * marsruutimine elab (HARD #5 — üks transform, kõik kutsujad: müügi-subscriber + route-preview).
 *
 * qty-allikas = xl_stock_cost (2a pearaamatu tuletis). avg_cost_net_cents = kaalutud keskmine.
 */
import type { Client } from "pg"

export type OwnRoute = {
  route: "own" | "dropship"
  ownPortion: number
  dropshipPortion: number
  ownQty: number
}

/**
 * Puhas funktsioon: mitu ühikut müüakse OMA laost vs dropship. "Oma enne dropshippi."
 * buffer = oma-lao turvavaru (vaikimisi 0 — füüsiline laoseis on kindel; feedi-puhver on ERALDI
 * ja elab feed-stock.mjs-s). ownPortion ei ületa kunagi nõutud kogust ega (ownQty-buffer).
 */
export function routeLine(ownQty: number, requested: number, buffer = 0): OwnRoute {
  const avail = Math.max(0, Math.floor(Number(ownQty) || 0) - Math.max(0, Math.floor(buffer)))
  const req = Math.max(0, Math.floor(Number(requested) || 0))
  const ownPortion = Math.min(avail, req)
  const dropshipPortion = req - ownPortion
  return {
    route: ownPortion > 0 ? "own" : "dropship",
    ownPortion,
    dropshipPortion,
    ownQty: Math.max(0, Math.floor(Number(ownQty) || 0)),
  }
}

/** Oma laoseis + kaalutud keskmine ühe SKU kohta (summeeritud üle lokatsioonide kui mitu). */
export async function ownStockBySku(
  client: Client,
  sku: string,
  locationId?: string | null
): Promise<{ qty: number; avgCostNetCents: number }> {
  if (!sku) return { qty: 0, avgCostNetCents: 0 }
  const params: any[] = [String(sku).trim()]
  let where = `sku = $1`
  if (locationId) {
    params.push(locationId)
    where += ` AND location_id = $2`
  }
  // Kaalutud keskmine üle lokatsioonide = Σ(qty*avg)/Σqty; ühe lokatsiooni korral = see avg.
  const { rows } = await client.query<{ qty: string; avg: string }>(
    `SELECT COALESCE(SUM(qty_on_hand),0) AS qty,
            CASE WHEN COALESCE(SUM(qty_on_hand),0) > 0
                 THEN ROUND(SUM(qty_on_hand::numeric * avg_cost_net_cents) / SUM(qty_on_hand))
                 ELSE 0 END AS avg
       FROM xl_stock_cost
      WHERE ${where}`,
    params
  )
  const qty = Math.max(0, Math.floor(Number(rows[0]?.qty ?? 0)))
  const avgCostNetCents = Math.max(0, Math.round(Number(rows[0]?.avg ?? 0)))
  return { qty, avgCostNetCents }
}

/** Kogu oma-lao kaart sku→qty (sünk-skriptidele: feed-stock in_stock/stocked_quantity OR-in). */
export async function ownStockMap(
  client: Client,
  locationId?: string | null
): Promise<Map<string, number>> {
  const params: any[] = []
  let where = `sku IS NOT NULL AND qty_on_hand > 0`
  if (locationId) {
    params.push(locationId)
    where += ` AND location_id = $1`
  }
  const { rows } = await client.query<{ sku: string; qty: string }>(
    `SELECT sku, SUM(qty_on_hand) AS qty FROM xl_stock_cost WHERE ${where} GROUP BY sku`,
    params
  )
  const m = new Map<string, number>()
  for (const r of rows) {
    const q = Math.max(0, Math.floor(Number(r.qty)))
    if (q > 0) m.set(String(r.sku).trim(), q)
  }
  return m
}
