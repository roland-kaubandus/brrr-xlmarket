/**
 * Outlet-hinna abifunktsioonid (backend pool).
 *
 * HARD RULE #5: SAMA algoritm kui storefront/lib/outlet-pricing.ts (hard bundle-piir → dubleeritud).
 *   Muutes uuenda MÕLEMAT. Siin ainult see, mida backend vajab (aruande partii-jaotus).
 */

/**
 * Proportsionaalne jaotus (PARTII aruanne): jaga totalCents kaaludega võrdeliselt,
 * summa jääb TÄPSELT totalCents (largest-remainder, 0 ümardus-triiv).
 * Kasutus: partii edasimüügitulu + ostuhind lähte-ühikutele (kaal = ühiku algne bruto),
 * et iga return_id tulemus aruandes oleks õige.
 */
export function allocateProportional(totalCents: number, weights: number[]): number[] {
  const n = weights.length
  if (n === 0) return []
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum <= 0) {
    const base = Math.floor(totalCents / n)
    const out = Array(n).fill(base)
    const rem = totalCents - base * n
    for (let i = 0; i < rem; i++) out[i] += 1
    return out
  }
  const exact = weights.map((w) => (totalCents * Math.max(0, w)) / sum)
  const out = exact.map((x) => Math.floor(x))
  const used = out.reduce((a, b) => a + b, 0)
  const rem = totalCents - used
  const order = exact
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac)
  for (let k = 0; k < rem; k++) out[order[k % n].i] += 1
  return out
}
