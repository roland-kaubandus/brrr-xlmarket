/**
 * order-stock.ts — Tellimuse müük → oma-lao pearaamat (Järk 2c).
 *
 * order.placed → applyOrderSale: iga rea kohta marsruut (oma enne dropshippi, own-stock.ts),
 * ownPortion > 0 → NEGATIIVNE 'sale' liikumine (kaalutud keskmine hind hetkeseisust) → oma
 * laoseis langeb. dropship-osa EI puuduta oma ladu (tarnija täidab). COGS (2e) loeb need read.
 *
 * order.canceled → reverseOrderSale = undoBatch(orderId): müük tagasi (COGS ei arvesta tühistatut).
 * TAGASTUS on ERALDI (positiivne 'return' liikumine warehouse-queue restock'ist) — müük jääb,
 * kaup tuleb füüsiliselt tagasi lattu.
 *
 * Idempotentne: olemas mitte-undone 'sale' batch_id=orderId → no-op (subscriber võib korduda).
 * Fail-open kutsuja vastutus (subscriber): viga EI blokeeri tellimust (HARD #6).
 */
import type { Client } from "pg"
import { insertMovement, undoBatch } from "./stock-ledger.js"
import { ownStockBySku, routeLine } from "./own-stock.js"

export type OrderSaleLine = {
  variantId: string
  sku?: string | null
  quantity: number
}

export type OrderSaleResult = {
  applied: boolean
  soldFromOwn: number // ühikuid oma laost
  linesTouched: number
  alreadyApplied: boolean
}

/**
 * Rakenda tellimuse müük oma-laole. EELDAB transaktsiooni (BEGIN). Idempotentne batch_id=orderId kaudu.
 * locationId = site-profiili ladu (kutsuja annab; nii ei sõltu see modul site-profile impordist).
 */
export async function applyOrderSale(
  client: Client,
  args: { orderId: string; locationId: string; lines: OrderSaleLine[]; actor?: string | null }
): Promise<OrderSaleResult> {
  const { orderId, locationId, lines, actor } = args
  if (!orderId || !locationId) throw new Error("order-stock: orderId+locationId kohustuslikud")

  // Idempotentsus: kas sellele tellimusele on juba mitte-undone müük kirjas?
  const { rows: existing } = await client.query<{ n: string }>(
    `SELECT COUNT(*) AS n FROM xl_stock_movement
      WHERE batch_id = $1 AND reason = 'sale' AND undone_at IS NULL`,
    [orderId]
  )
  if (Number(existing[0]?.n ?? 0) > 0) {
    return { applied: false, soldFromOwn: 0, linesTouched: 0, alreadyApplied: true }
  }

  let soldFromOwn = 0
  let linesTouched = 0
  for (const line of lines) {
    const sku = line.sku ? String(line.sku).trim() : null
    const qty = Math.max(0, Math.floor(Number(line.quantity) || 0))
    if (!line.variantId || qty <= 0) continue
    if (!sku) continue // ilma SKU-ta ei saa oma-lao seisu lugeda → dropship (ei puuduta ladu)

    // 🔒 SAMAAEGSUS-VÄRAV (Järk 2c, viimase-tüki võidujooks): transaktsiooni-advisory-lukk SKU
    // kohta serialiseerib kaks samaaegset tellimust, mis tahavad sama ühikut. Ilma selleta loeksid
    // mõlemad ownQty=1 ENNE teineteise commit'i → mõlemad -1 → laoseis -1 (ületarbimine). Lukuga:
    // esimene müüb (qty→0), teine OOTAB, loeb uuesti 0 → ownPortion=0 → ladu puutumata (dropship/
    // flag). Auto-vabaneb COMMIT/ROLLBACK-il. hashtextbigint(sku+location) = determ. lukk-võti.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`${locationId}:${sku}`])

    const { qty: ownQty, avgCostNetCents } = await ownStockBySku(client, sku, locationId)
    const r = routeLine(ownQty, qty)
    if (r.ownPortion <= 0) continue // kõik dropship → ladu puutumata

    await insertMovement(client, {
      variantId: line.variantId,
      sku,
      locationId,
      delta: -r.ownPortion,
      reason: "sale",
      ref: orderId,
      batchId: orderId,
      unitCostNetCents: avgCostNetCents || null,
      actor: actor ?? null,
      note: `Müük tellimusest ${orderId} (oma laost ${r.ownPortion}/${qty})`,
    })
    soldFromOwn += r.ownPortion
    linesTouched++
  }

  return { applied: soldFromOwn > 0, soldFromOwn, linesTouched, alreadyApplied: false }
}

/** Tühista tellimuse müük (order.canceled): kõik 'sale' batch_id=orderId → undone + recompute. */
export async function reverseOrderSale(
  client: Client,
  orderId: string,
  undoneBy: string
): Promise<number> {
  if (!orderId) return 0
  return await undoBatch(client, orderId, undoneBy)
}
