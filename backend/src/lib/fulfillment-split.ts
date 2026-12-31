/**
 * fulfillment-split.ts — Segaostukorv split-saadetis (Järk 2d SSoT).
 *
 * Reegel (Tarmo 2d): korvi/tellimuse rida, mille kogus on OMA laos → "oma lao" saadetis;
 * ülejäänu → "dropship" saadetis. Marsruutimine per rida = routeLine (2c own-stock.ts,
 * "oma enne dropshippi"). ÜKS rida võib jaguneda MÕLEMASSE saadetisesse (osa laost, osa
 * dropship). See moodul on AINUS koht, kus korvi/tellimuse saadetis-jaotus elab
 * (HARD #5 — üks transform, kutsujad: kassa-kuva + oma-lao väljastus/pakkimisnimekiri).
 *
 * HARD #6 ohutu vaikimisi: ownQty=0 → kõik dropship (praegune käitumine säilib).
 */
import { routeLine } from "./own-stock.js"

export type SplitLineInput = {
  lineId: string
  sku: string | null
  quantity: number
  ownQty: number
  buffer?: number
}

export type SplitLineOut = { lineId: string; sku: string | null; quantity: number }

export type ShipmentKind = "own" | "dropship"

export type SplitResult = {
  own: SplitLineOut[]
  dropship: SplitLineOut[]
  /** true kui korv jaguneb MÕLEMASSE saadetisesse (vaja 2 saadetise kuva). */
  mixed: boolean
  ownUnits: number
  dropshipUnits: number
}

/**
 * Jaga korvi/tellimuse read oma-lao ja dropship-saadetisteks (per-ühik, routeLine'i järgi).
 * Puhas funktsioon — ei puutu DB-d; kutsuja annab ownQty iga rea kohta (xl_stock_cost'ist).
 */
export function splitLines(lines: SplitLineInput[]): SplitResult {
  const own: SplitLineOut[] = []
  const dropship: SplitLineOut[] = []
  let ownUnits = 0
  let dropshipUnits = 0
  for (const l of Array.isArray(lines) ? lines : []) {
    const r = routeLine(l.ownQty, l.quantity, l.buffer ?? 0)
    if (r.ownPortion > 0) {
      own.push({ lineId: l.lineId, sku: l.sku ?? null, quantity: r.ownPortion })
      ownUnits += r.ownPortion
    }
    if (r.dropshipPortion > 0) {
      dropship.push({ lineId: l.lineId, sku: l.sku ?? null, quantity: r.dropshipPortion })
      dropshipUnits += r.dropshipPortion
    }
  }
  return {
    own,
    dropship,
    mixed: own.length > 0 && dropship.length > 0,
    ownUnits,
    dropshipUnits,
  }
}
