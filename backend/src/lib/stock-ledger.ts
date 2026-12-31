/**
 * stock-ledger.ts — Oma-lao liikumis-pearaamatu SSoT (Järk 2a).
 *
 * ÜKS moodul, kõik kutsujad (HARD #5): käsitsi-korrigeerimine · CSV-import · tulevane müük/tagastus
 * (2c/2e) kasutavad SAMU funktsioone. Kaks tabelit (migratsioon 036):
 *   xl_stock_movement — append-only pearaamat (undo = undone_at märge, EI kustutata).
 *   xl_stock_cost      — jooksev seis, TULETATUD replay'ga kõigist mitte-undone liikumistest.
 *
 * Kaalutud keskmine (Tarmo kinnitatud): recomputeStockCost replayb liikumised created_at järjekorras:
 *   cost-kandev sisse-liikumine (delta>0 && unit_cost_net_cents!=null):
 *     uus_avg = round((qty*avg + delta*unit_cost) / (qty+delta)); qty += delta
 *   muu (müük/tagastus/korrigeerimine ilma hinnata): qty += delta; avg jääb.
 *   Lõpp-qty < 0 → viga (ei luba negatiivset laoseisu).
 * Replay = ALATI korrektne ka undo järel (undone rida lihtsalt vahele jäetakse).
 */
import type { Client } from "pg"

export type StockReason = "receive" | "import" | "adjust" | "return" | "cancel" | "sale"

export type MovementInput = {
  variantId: string
  sku?: string | null
  locationId: string
  delta: number
  reason: StockReason
  ref?: string | null
  unitCostNetCents?: number | null
  actor?: string | null
  note?: string | null
  batchId?: string | null
}

export type StockCostState = {
  variant_id: string
  location_id: string
  sku: string | null
  qty_on_hand: number
  avg_cost_net_cents: number
  updated_at: string
}

export function genId(prefix: string): string {
  const rnd = Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10)
  return `${prefix}_${Date.now().toString(36)}${rnd}`.slice(0, 40)
}

/**
 * Replay kõik mitte-undone liikumised (variant+location) created_at, siis id järjekorras → qty + kaalutud avg.
 * Upsertib xl_stock_cost. Tagastab arvutatud seisu. Negatiivse qty korral viskab vea (kutsuja rollbackib).
 */
export async function recomputeStockCost(
  client: Client,
  variantId: string,
  locationId: string
): Promise<StockCostState> {
  const { rows } = await client.query<{
    delta: number
    reason: string
    unit_cost_net_cents: number | null
    sku: string | null
  }>(
    `SELECT delta, reason, unit_cost_net_cents, sku
       FROM xl_stock_movement
      WHERE variant_id = $1 AND location_id = $2 AND undone_at IS NULL
      ORDER BY created_at ASC, id ASC`,
    [variantId, locationId]
  )

  let qty = 0
  let avg = 0
  let sku: string | null = null
  for (const r of rows) {
    const delta = Number(r.delta)
    if (r.sku) sku = r.sku
    if (delta > 0 && r.unit_cost_net_cents != null) {
      const unit = Number(r.unit_cost_net_cents)
      const newQty = qty + delta
      avg = newQty > 0 ? Math.round((qty * avg + delta * unit) / newQty) : 0
      qty = newQty
    } else {
      qty += delta
    }
    if (qty < 0) {
      throw new Error(
        `stock-ledger: negatiivne laoseis variant=${variantId} location=${locationId} (qty=${qty})`
      )
    }
  }

  await client.query(
    `INSERT INTO xl_stock_cost (variant_id, location_id, sku, qty_on_hand, avg_cost_net_cents, updated_at)
     VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (variant_id, location_id)
     DO UPDATE SET sku = EXCLUDED.sku, qty_on_hand = EXCLUDED.qty_on_hand,
                   avg_cost_net_cents = EXCLUDED.avg_cost_net_cents, updated_at = now()`,
    [variantId, locationId, sku, qty, avg]
  )

  return {
    variant_id: variantId,
    location_id: locationId,
    sku,
    qty_on_hand: qty,
    avg_cost_net_cents: avg,
    updated_at: new Date().toISOString(),
  }
}

/**
 * Lisa liikumine + recompute. EELDAB, et kutsuja on juba transaktsioonis (BEGIN) — nii et
 * negatiivse-qty vea korral rollbackitakse nii movement kui cost. Tagastab {id, state}.
 */
export async function insertMovement(
  client: Client,
  m: MovementInput
): Promise<{ id: string; state: StockCostState }> {
  if (!m.variantId || !m.locationId) throw new Error("stock-ledger: variantId+locationId kohustuslikud")
  if (!Number.isInteger(m.delta) || m.delta === 0) throw new Error("stock-ledger: delta peab olema nullist erinev täisarv")
  const id = genId("stmv")
  await client.query(
    `INSERT INTO xl_stock_movement
       (id, variant_id, sku, location_id, delta, reason, ref, unit_cost_net_cents, actor, note, batch_id, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now())`,
    [
      id,
      m.variantId,
      m.sku ?? null,
      m.locationId,
      m.delta,
      m.reason,
      m.ref ?? null,
      m.unitCostNetCents ?? null,
      m.actor ?? null,
      m.note ?? null,
      m.batchId ?? null,
    ]
  )
  const state = await recomputeStockCost(client, m.variantId, m.locationId)
  return { id, state }
}

/**
 * Undo üksik liikumine (undone_at märge) + recompute. Idempotentne (juba undone → no-op).
 * EELDAB transaktsiooni. Tagastab muudetud variant/location seisu (null kui liikumist ei leitud).
 */
export async function undoMovement(
  client: Client,
  movementId: string,
  undoneBy: string
): Promise<StockCostState | null> {
  const { rows } = await client.query<{ variant_id: string; location_id: string; undone_at: string | null }>(
    `SELECT variant_id, location_id, undone_at FROM xl_stock_movement WHERE id = $1`,
    [movementId]
  )
  if (rows.length === 0) return null
  const { variant_id, location_id } = rows[0]
  if (!rows[0].undone_at) {
    await client.query(
      `UPDATE xl_stock_movement SET undone_at = now(), undone_by = $2 WHERE id = $1 AND undone_at IS NULL`,
      [movementId, undoneBy]
    )
  }
  return await recomputeStockCost(client, variant_id, location_id)
}

/**
 * Undo terve batch (CSV-import undo). Märgib kõik batch_id read undone, recompute igale puudutatud
 * variant/location paarile. Tagastab puudutatud paaride arvu.
 */
export async function undoBatch(client: Client, batchId: string, undoneBy: string): Promise<number> {
  const { rows } = await client.query<{ variant_id: string; location_id: string }>(
    `SELECT DISTINCT variant_id, location_id FROM xl_stock_movement WHERE batch_id = $1 AND undone_at IS NULL`,
    [batchId]
  )
  if (rows.length === 0) return 0
  await client.query(
    `UPDATE xl_stock_movement SET undone_at = now(), undone_by = $2 WHERE batch_id = $1 AND undone_at IS NULL`,
    [batchId, undoneBy]
  )
  for (const r of rows) {
    await recomputeStockCost(client, r.variant_id, r.location_id)
  }
  return rows.length
}
