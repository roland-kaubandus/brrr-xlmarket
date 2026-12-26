/**
 * order-status — DEKOREERITUD väljade (makstud / väljastatud / kogus) TOORE-SQL SSoT.
 *
 * MIKS üks jagatud moodul (Tarmo 2026-12-26): Medusa v2-s payment_status /
 * fulfillment_status on DEKOREERITUD väljad — neid EI tagasta query.graph ("order"
 * entity annab ainult id/display_id/created_at…) EGA order-mooduli listOrders({select}).
 * Toorainete arvutus query.graph kaudu kukub samuti: `items.detail.quantity` / `*items`
 * → "Item version is required to load adjustments" (versioonitud order_item, sama pere
 * kui rogue-index intsident), `items.quantity` → undefined. (Tõendatud `medusa exec`.)
 *
 * Seega loeme OTSE DB-st. SEE moodul on AINUS koht, kus seda SQL-i kirjutatakse — iga
 * moodul (2 jälgimiskoodid, dispatch-reminder, tulevased 3/8 arve/aruanne) KUTSUB
 * siit, EI kirjuta oma order_item/payment_collection SQL-i. Smoke S64 valvab seda.
 *
 * Reeglid (SSoT):
 *   KOGUS / VÄLJASTUS  = order_item jooksval order.version'il (JOIN o.version = oi.version)
 *   MAKSTUD            = Σ payment_collection.captured_amount ≥ Σ amount  (ja amount > 0)
 *   TÄIELIKULT VÄLJAST = Σ order_item.fulfilled_quantity ≥ Σ quantity  (ja quantity > 0)
 */

/** Minimaalne pg-kliendi liides — sobib nii `pg` Client kui Pool. */
export interface PgLike {
  query<T = any>(
    text: string,
    values?: any[]
  ): Promise<{ rows: T[]; rowCount: number | null }>
}

export interface OrderLineSummary {
  /** Ridade arv (distinct order_item, jooksev versioon). */
  lines: number
  /** Σ quantity. */
  totalQty: number
  /** Σ fulfilled_quantity. */
  fulfilledQty: number
}

const SQL_LINE_SUMMARY = `
  SELECT COUNT(*)::int                         AS lines,
         COALESCE(SUM(oi.quantity), 0)::int    AS total_qty,
         COALESCE(SUM(oi.fulfilled_quantity), 0)::int AS fulfilled_qty
    FROM order_item oi
    JOIN "order" o ON o.id = oi.order_id AND o.version = oi.version
   WHERE oi.order_id = $1 AND oi.deleted_at IS NULL`

/** Ühe tellimuse rea-kokkuvõte (ridade arv + kogused) jooksval order.version'il. */
export async function getOrderLineSummary(
  client: PgLike,
  orderId: string
): Promise<OrderLineSummary> {
  const { rows } = await client.query<{
    lines: number
    total_qty: number
    fulfilled_qty: number
  }>(SQL_LINE_SUMMARY, [orderId])
  const r = rows[0]
  return {
    lines: r?.lines ?? 0,
    totalQty: r?.total_qty ?? 0,
    fulfilledQty: r?.fulfilled_qty ?? 0,
  }
}

/** Erand 1: tellimus = täpselt 1 rida × kogus 1 (→ esimene kood = auto-väljastus). */
export function isSingleLineQty1(s: OrderLineSummary): boolean {
  return s.lines === 1 && s.totalQty === 1
}

/** Mitu toodet/ühikut → ülejäänu võib tulla eraldi pakis (paki-kirja lause). */
export function isMultiItem(s: OrderLineSummary): boolean {
  return s.lines > 1 || s.totalQty > 1
}

/** Täielikult väljastatud (Σ fulfilled ≥ Σ quantity, ja quantity > 0). */
export function isFullyDispatched(s: OrderLineSummary): boolean {
  return s.totalQty > 0 && s.fulfilledQty >= s.totalQty
}

const SQL_ORDER_PAID = `
  SELECT COALESCE(SUM(pc.amount), 0)          AS amount,
         COALESCE(SUM(pc.captured_amount), 0) AS captured
    FROM order_payment_collection opc
    JOIN payment_collection pc
      ON pc.id = opc.payment_collection_id AND pc.deleted_at IS NULL
   WHERE opc.order_id = $1 AND opc.deleted_at IS NULL`

/** Kas tellimus on MAKSTUD (Σ captured ≥ Σ amount, amount > 0). */
export async function isOrderPaid(client: PgLike, orderId: string): Promise<boolean> {
  const { rows } = await client.query<{ amount: string; captured: string }>(
    SQL_ORDER_PAID,
    [orderId]
  )
  const amount = Number(rows[0]?.amount ?? 0)
  const captured = Number(rows[0]?.captured ?? 0)
  return amount > 0 && captured >= amount
}

export interface OverdueDispatchRow {
  id: string
  display_id: number | null
  age_days: number
  qty: number
  fq: number
}

const SQL_OVERDUE_DISPATCH = `
  WITH paid AS (
    SELECT opc.order_id,
           SUM(pc.amount)          AS amount,
           SUM(pc.captured_amount) AS captured
    FROM order_payment_collection opc
    JOIN payment_collection pc
      ON pc.id = opc.payment_collection_id AND pc.deleted_at IS NULL
    WHERE opc.deleted_at IS NULL
    GROUP BY opc.order_id
  ),
  disp AS (
    SELECT oi.order_id,
           SUM(oi.quantity)           AS qty,
           SUM(oi.fulfilled_quantity) AS fq
    FROM order_item oi
    JOIN "order" o ON o.id = oi.order_id AND o.version = oi.version
    WHERE oi.deleted_at IS NULL
    GROUP BY oi.order_id
  )
  SELECT o.id,
         o.display_id,
         EXTRACT(DAY FROM (now() - o.created_at))::int AS age_days,
         d.qty::int AS qty,
         d.fq::int  AS fq
  FROM "order" o
  JOIN paid p ON p.order_id = o.id
  JOIN disp d ON d.order_id = o.id
  WHERE o.deleted_at IS NULL
    AND o.created_at < $1
    AND p.amount > 0 AND p.captured >= p.amount
    AND d.qty > 0 AND d.fq < d.qty
  ORDER BY o.created_at ASC
  LIMIT 1000`

/** Makstud AGA pole täielikult väljastatud, vanemad kui cutoff (dispatch-reminder job). */
export async function listOverdueDispatchOrders(
  client: PgLike,
  cutoffIso: string
): Promise<OverdueDispatchRow[]> {
  const { rows } = await client.query<OverdueDispatchRow>(SQL_OVERDUE_DISPATCH, [cutoffIso])
  return rows
}
