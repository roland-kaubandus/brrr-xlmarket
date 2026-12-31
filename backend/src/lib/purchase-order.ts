/**
 * Ostutellimuse (PO) SSoT — Järk 2b. Üks moodul, kõik kutsujad (HARD #5).
 *
 * Voog: loo (draft) → lisa read → telli (ordered) → võta vastu (receive) →
 *        iga rea tegelik kogus + tegelik soetushind → xl_stock_movement(receive)
 *        → xl_stock_cost kaalutud keskmine (036 recomputeStockCost) → qty_received uueneb
 *        → kui kõik read täis võetud → status 'received'.
 *
 * Vastuvõtt EI arvuta ise kaalutud keskmist — see tuleb insertMovement/recomputeStockCost'ist
 * (kaalutud keskmine = (vana_qty×vana_avg + recv_qty×recv_cost)/(vana_qty+recv_qty)).
 *
 * Kõik funktsioonid EELDAVAD, et kutsuja on juba transaktsioonis (BEGIN), v.a *Tx-wrapperid.
 */
import { Client } from "pg"
import { genId, insertMovement } from "./stock-ledger.js"
import { activeWarehouseLocationId } from "./site-profile.js"

export type PoStatus = "draft" | "ordered" | "received" | "closed" | "cancelled"

export type PoLineInput = {
  variantId: string
  sku?: string | null
  qtyOrdered: number
  expectedCostNetCents?: number | null
}

export type PoLine = {
  id: string
  po_id: string
  variant_id: string
  sku: string | null
  qty_ordered: number
  qty_received: number
  expected_cost_net_cents: number | null
  actual_cost_net_cents: number | null
  created_at: string
}

export type PurchaseOrder = {
  id: string
  supplier_slug: string | null
  status: PoStatus
  reference: string | null
  note: string | null
  actor: string | null
  ordered_at: string | null
  received_at: string | null
  created_at: string
  updated_at: string
  lines: PoLine[]
}

/** Loo PO (draft) koos ridadega. Eeldab transaktsiooni. */
export async function createPurchaseOrder(
  client: Client,
  input: {
    supplierSlug?: string | null
    reference?: string | null
    note?: string | null
    actor?: string | null
    lines?: PoLineInput[]
  }
): Promise<PurchaseOrder> {
  const id = genId("xlpo")
  await client.query(
    `INSERT INTO xl_purchase_order (id, supplier_slug, status, reference, note, actor, created_at, updated_at)
     VALUES ($1,$2,'draft',$3,$4,$5, now(), now())`,
    [id, input.supplierSlug ?? null, input.reference ?? null, input.note ?? null, input.actor ?? null]
  )
  for (const l of input.lines ?? []) {
    await addLine(client, id, l)
  }
  return (await getPurchaseOrder(client, id))!
}

/** Lisa rida. Eeldab transaktsiooni. Validaatorid viskavad. */
export async function addLine(client: Client, poId: string, l: PoLineInput): Promise<PoLine> {
  if (!l.variantId) throw new Error("po: variantId kohustuslik")
  const qty = Math.round(Number(l.qtyOrdered))
  if (!Number.isInteger(qty) || qty < 0) throw new Error("po: qtyOrdered peab olema >= 0 täisarv")
  const expected =
    l.expectedCostNetCents != null && l.expectedCostNetCents !== (undefined as any)
      ? Math.round(Number(l.expectedCostNetCents))
      : null
  if (expected != null && (!Number.isFinite(expected) || expected < 0))
    throw new Error("po: expectedCostNetCents peab olema >= 0")
  const id = genId("xlpol")
  await client.query(
    `INSERT INTO xl_purchase_order_line
       (id, po_id, variant_id, sku, qty_ordered, qty_received, expected_cost_net_cents, created_at)
     VALUES ($1,$2,$3,$4,$5,0,$6, now())`,
    [id, poId, l.variantId, l.sku ?? null, qty, expected]
  )
  await touch(client, poId)
  const { rows } = await client.query<PoLine>(`SELECT * FROM xl_purchase_order_line WHERE id = $1`, [id])
  return rows[0]
}

/** Muuda staatust. 'ordered' seab ordered_at; 'received'/'closed'/'cancelled' lubatud. Eeldab transaktsiooni. */
export async function setStatus(client: Client, poId: string, status: PoStatus): Promise<void> {
  const valid: PoStatus[] = ["draft", "ordered", "received", "closed", "cancelled"]
  if (!valid.includes(status)) throw new Error(`po: tundmatu staatus ${status}`)
  if (status === "ordered") {
    await client.query(
      `UPDATE xl_purchase_order SET status = $2, ordered_at = COALESCE(ordered_at, now()), updated_at = now() WHERE id = $1`,
      [poId, status]
    )
  } else {
    await client.query(`UPDATE xl_purchase_order SET status = $2, updated_at = now() WHERE id = $1`, [poId, status])
  }
}

async function touch(client: Client, poId: string): Promise<void> {
  await client.query(`UPDATE xl_purchase_order SET updated_at = now() WHERE id = $1`, [poId])
}

/** Loe PO + read. */
export async function getPurchaseOrder(client: Client, poId: string): Promise<PurchaseOrder | null> {
  const { rows } = await client.query<PurchaseOrder>(`SELECT * FROM xl_purchase_order WHERE id = $1`, [poId])
  if (rows.length === 0) return null
  const po = rows[0]
  const { rows: lines } = await client.query<PoLine>(
    `SELECT * FROM xl_purchase_order_line WHERE po_id = $1 ORDER BY created_at ASC, id ASC`,
    [poId]
  )
  po.lines = lines
  return po
}

export type ReceiveLineInput = {
  lineId: string
  qty: number
  actualCostNetCents: number
}

/**
 * Võta PO vastu (osaliselt või täielikult). Iga rida: kogus + tegelik soetushind →
 * xl_stock_movement(receive, ref=po_id, unit_cost=actual) → kaalutud keskmine (036).
 * qty_received += recv_qty. Kui KÕIK read täis võetud → status 'received', received_at.
 * Eeldab transaktsiooni. Tagastab uuendatud PO.
 */
export async function receivePurchaseOrder(
  client: Client,
  poId: string,
  receives: ReceiveLineInput[],
  actor?: string | null
): Promise<PurchaseOrder> {
  const po = await getPurchaseOrder(client, poId)
  if (!po) throw new Error("po: tellimust ei leitud")
  if (po.status === "cancelled") throw new Error("po: tühistatud tellimust ei saa vastu võtta")
  const locationId = activeWarehouseLocationId()
  if (!locationId) throw new Error("po: site-profiilil puudub lao-lokatsioon")

  const byId = new Map(po.lines.map((l) => [l.id, l]))
  for (const r of receives) {
    const line = byId.get(r.lineId)
    if (!line) throw new Error(`po: rida ${r.lineId} ei kuulu sellele tellimusele`)
    const qty = Math.round(Number(r.qty))
    if (!Number.isInteger(qty) || qty <= 0) continue // 0/skip rida — ei liiguta
    const cost = Math.round(Number(r.actualCostNetCents))
    if (!Number.isFinite(cost) || cost < 0) throw new Error(`po: rida ${r.lineId} soetushind peab olema >= 0`)
    await insertMovement(client, {
      variantId: line.variant_id,
      sku: line.sku,
      locationId,
      delta: qty,
      reason: "receive",
      ref: poId,
      unitCostNetCents: cost,
      actor: actor ?? po.actor ?? null,
      note: `PO ${poId} vastuvõtt`,
      batchId: poId,
    })
    await client.query(
      `UPDATE xl_purchase_order_line
          SET qty_received = qty_received + $2, actual_cost_net_cents = $3
        WHERE id = $1`,
      [line.id, qty, cost]
    )
  }

  // Staatus: kui iga rea qty_received >= qty_ordered (ja vähemalt midagi tellitud) → received.
  const fresh = await getPurchaseOrder(client, poId)
  if (fresh) {
    const anyOrdered = fresh.lines.some((l) => l.qty_ordered > 0)
    const allReceived = fresh.lines.every((l) => l.qty_received >= l.qty_ordered)
    if (anyOrdered && allReceived && fresh.status !== "received" && fresh.status !== "closed") {
      await client.query(
        `UPDATE xl_purchase_order SET status = 'received', received_at = COALESCE(received_at, now()), updated_at = now() WHERE id = $1`,
        [poId]
      )
    } else {
      await touch(client, poId)
    }
  }
  return (await getPurchaseOrder(client, poId))!
}

/** Loenda PO-sid (list). */
export async function listPurchaseOrders(
  client: Client,
  opts: { status?: PoStatus | null; limit?: number } = {}
): Promise<PurchaseOrder[]> {
  const limit = Math.min(Math.max(Number(opts.limit) || 100, 1), 500)
  const params: any[] = []
  let where = ""
  if (opts.status) {
    params.push(opts.status)
    where = `WHERE status = $1`
  }
  params.push(limit)
  const { rows } = await client.query<PurchaseOrder>(
    `SELECT * FROM xl_purchase_order ${where} ORDER BY created_at DESC LIMIT $${params.length}`,
    params
  )
  // Read koondatult (üks päring).
  const ids = rows.map((r) => r.id)
  if (ids.length > 0) {
    const { rows: lines } = await client.query<PoLine>(
      `SELECT * FROM xl_purchase_order_line WHERE po_id = ANY($1) ORDER BY created_at ASC, id ASC`,
      [ids]
    )
    const byPo = new Map<string, PoLine[]>()
    for (const l of lines) {
      if (!byPo.has(l.po_id)) byPo.set(l.po_id, [])
      byPo.get(l.po_id)!.push(l)
    }
    for (const po of rows) po.lines = byPo.get(po.id) ?? []
  } else {
    for (const po of rows) po.lines = []
  }
  return rows
}
