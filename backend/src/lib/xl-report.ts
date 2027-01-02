/**
 * xl-report.ts — KUU ARUANDE aggregatsioon (ÜKS SSoT).
 *
 * HARD RULE #5: üks transform, kaks kutsujat — buildMonthlyReport() jookseb nii
 *   (a) admin-route'ist (`/admin/xl-report`, Tarmo vaatab) kui
 *   (b) kuu-alguse cron-jobist (`jobs/monthly-report.ts`, auto-Telegram).
 * Üks kood → UI-arv ja Telegrami-arv EI lahkne kunagi.
 *
 * KÕIK summad SENTIDES (nagu Medusa order.total / xl_order_line_cost.*_cents).
 * Vorming (koma/punkt, valuuta) toimub ALLES kuvamisel (storefront formatPrice,
 * locale profiilist — HARD RULE #14). See lib EI vorminda, ei hardcode'i keelt.
 *
 * Allikad:
 *  - MÜÜK: Medusa dekoreeritud order-totals (query.graph) + computeInvoiceTotals SSoT.
 *  - OSTUHIND (COGS) + marginaal: xl_order_line_cost (feed/invoice/estimated).
 *  - TAGASTUSED: xl_return_reason (põhjused) + credit_note_number (kreeditarved) +
 *    montonio_refund (päris raha, ainult status='confirmed').
 *  - KAUBA SAATUS (dispositsioon): xl_return_review.disposition + return_item → xl_order_line_cost.
 *  - OUTLET: disposition='outlet' paigutused (algne ostuhind); edasimüügi-tulu JÄLGIMATU → null.
 *  - NETO: müügi-marginaal − tagastatud raha − praak (mahakanne).
 */
import type { Client } from "pg"
import { computeInvoiceTotals } from "./invoice-totals.js"
import type { OrderData } from "./email.js"
import { DISPOSITION_CODES, RETURN_REASON_CODES } from "./return-taxonomy.js"
import { shopVatRate } from "./site-profile.js"
import { getEffectiveShippingEur } from "./supplier-shipping.js"

export interface MonthlyReport {
  period: { from: string; to: string }
  currency: string
  generatedAt: string
  sales: {
    orders: number
    itemsGross: number
    shippingGross: number
    grandTotal: number
    net: number
    vat: number
    vatRate: number
    goodsNet: number
    cogs: number
    /** 2e: osa COGS-ist, mis tuli OMA-LAO müügist tegeliku kaalutud keskmise hinnaga (sale-pearaamat). */
    cogsOwnActual: number
    /** 2e: ühikuid, mille COGS tuli oma-lao tegelikust kaalutud keskmisest (ülejäänu = feed/estimated). */
    cogsOwnUnits: number
    costRows: number
    costSource: { feed: number; invoice: number; estimated: number }
    marginEur: number
    marginPct: number
  }
  returns: {
    count: number
    valueGross: number
    pctOfSales: number
    reasons: { code: string; count: number }[]
    creditNotes: number
    refunded: number
    refundPending: number
    refundFailed: number
    /** Ebaõnnestunud tagastusmaksed — per-rida "Lahenda" nupu jaoks (käsitsi-hüvitis). */
    refundFailedList: { id: string; displayId: number | null; amountCents: number; createdAt: string }[]
  }
  dispositions: {
    rows: { code: string; returns: number; tk: number; costNet: number }[]
  }
  outlet: {
    placements: number
    originalCost: number
    resaleRevenue: number | null // null = jälgimatu (tabel puudub); arv = edasimüügi-tulu (sentides, KM sees)
    resaleCount: number // mitu Outlet-ühikut müüdi sel perioodil (sold_at vahemikus)
    resaleCogs: number // müüdud Outlet-ühikute algne ostuhind (COGS, proportsionaalselt allika-ühikutele)
  }
  net: {
    // Valem lahti (Tarmo 2026-12-27): neto müük − neto ostuhind − praak − tagastuse tarnekulu.
    goodsNet: number // kaupade neto müük (marginaali alus)
    creditNet: number // kreeditarvete neto (tagastatud kauba müügiväärtus KM-ta)
    netSales: number // = goodsNet − creditNet
    cogs: number // ostuhind (COGS)
    returnedGoodsCost: number // tagasitulnud kauba ostuhind (kõik dispositsioonid, sh praak)
    netCogs: number // = cogs − returnedGoodsCost
    writeOff: number // praak (mahakanne)
    returnShipping: number // tagastuse tarnekulu (0 = pole teada)
    // Tarne (Tarmo 2027-01-02, Decision 1) — EI pass-through; mõlemad NETO-sse eraldi ridadena:
    shippingRevenueNet: number // kliendi tarnetasu TULU (KM-ta) = shippingGross ÷ (1+KM)
    supplierShippingCost: number // tarnija tarnekulu KULU KOKKU (KM-ta) = päris-arve (✓) + hinnang (≈)
    supplierShippingEstimated: number // nendest HINNANG (≈) — arveta tellimused × tarnetasu-hinnang (UI märk ≈)
    total: number // = netSales − netCogs − writeOff − returnShipping + shippingRevenueNet − supplierShippingCost
    // Säilitatud (info/ühilduvus): bruto marginaal + päris raha tagastatud.
    salesMargin: number
    refunded: number
  }
  /**
   * 2e: LAO JÄÄKVÄÄRTUS — oma lao varu väärtus soetushinnas (Σ qty_on_hand × avg_cost_net).
   * Bilansi-rida (EI ole P&L — ei lähe neto-tulemusse). `asOf='current'` = hetkeseis
   * genereerimisel (xl_stock_cost on jooksev tuletatud seis, mitte ajalooline hetktõmmis).
   */
  inventory: {
    valueNet: number // Σ(qty_on_hand × avg_cost_net_cents), sentides (KM-ta soetushind)
    units: number // Σ qty_on_hand (oma laos füüsiliselt)
    skus: number // mitu SKU-d qty_on_hand > 0
    asOf: "current"
  }
  control: {
    /** ok = ükski PÄRIS probleem (punane) puudub; kollased hoiatused ei murra ok-i. */
    ok: boolean
    /** 3-astmeline: roheline (puhas) · kollane (ainult info-hoiatused) · punane (päris probleem). */
    status: "green" | "yellow" | "red"
    /** PUNANE — raha (ebaõnnestunud refund) + arve-summade lahknevus. */
    problems: string[]
    /** KOLLANE — info-hoiatused (hinnangulised kulud, katvus puudulik). Ei ole päris probleem. */
    warnings: string[]
  }
}

interface BuildOpts {
  from: Date
  to: Date // eksklusiivne ülempiir
  query: { graph: (args: any) => Promise<{ data: any[] }> }
  pg: Client // juba ühendatud
}

function cents(n: unknown): number {
  const v = Number(n)
  return Number.isFinite(v) ? Math.round(v) : 0
}

export async function buildMonthlyReport(opts: BuildOpts): Promise<MonthlyReport> {
  const { from, to, query, pg } = opts
  const fromIso = from.toISOString()
  const toIso = to.toISOString()
  // KONTROLL: PUNANE = päris probleem (raha, arve-lahknevus) · KOLLANE = info-hoiatus.
  const problems: string[] = []
  const warnings: string[] = []

  // ── MÜÜK (Medusa dekoreeritud order-totals) ─────────────────────────────
  const { data: orders } = await query.graph({
    entity: "order",
    fields: [
      "id",
      "display_id",
      "created_at",
      "total",
      "subtotal",
      "shipping_total",
      "tax_total",
      "currency_code",
      "is_draft_order",
      "status",
      "items.*",
    ],
    filters: { created_at: { $gte: fromIso, $lt: toIso } },
  })

  let currency = "EUR"
  let sItemsGross = 0
  let sShippingGross = 0
  let sGrandTotal = 0
  let sNet = 0
  let sVat = 0
  let orderCount = 0
  for (const o of orders || []) {
    if (o.is_draft_order) continue
    if (o.status === "canceled") continue
    const tot = computeInvoiceTotals(o as unknown as OrderData)
    currency = (tot.currency || currency).toUpperCase()
    sItemsGross += cents(tot.itemsGross)
    sShippingGross += cents(tot.shippingGross)
    sGrandTotal += cents(tot.grandTotal)
    sNet += cents(tot.net)
    sVat += cents(tot.vat)
    orderCount++
  }
  // KM-määr tegelikust (fallback = aktiivse site KM-määr, HARD RULE #14) — EI hardcode'i.
  const vatRate = sNet > 0 && sVat > 0 ? Math.round((sVat / sNet) * 100) : Math.round(shopVatRate() * 100)

  // Liitumis-kontroll: kaubad + tarne = kokku (invoice SSoT garanteerib rea-tasandil,
  // aga agregaadi ümardus võib tekitada 1-2-sendilise hälbe → väike tolerants).
  const reconDiff = Math.abs(sItemsGross + sShippingGross - sGrandTotal)
  if (reconDiff > Math.max(orderCount, 2)) {
    // PUNANE — arve-summade lahknevus (päris probleem).
    problems.push(
      `Müügi liitumine ei klapi: kaubad+tarne=${sItemsGross + sShippingGross} ≠ kokku=${sGrandTotal} (hälve ${reconDiff} senti)`
    )
  }

  // ── OSTUHIND (COGS) + marginaal (xl_order_line_cost) ────────────────────
  // 2e: COGS eelistab OMA-LAO müügi TEGELIKKU kaalutud keskmist (sale-pearaamat
  //     unit_cost_net_cents, hetkeseisust müügil) ja kasutab feed/estimated kulu AINULT
  //     ülejäänud (dropship / mitte-oma-laost) ühikutele. Rea COGS =
  //        oma_cogs (ledger)  +  (rea_kogus − oma_ühikud) × feed_kulu.
  //     Eeldus: (order_id, variant_id) on xl_order_line_cost-is unikaalne (Medusa liidab
  //     sama variandi read ühte) — siis own_sale join ei dubleeri. Oma müük ≤ rea kogus
  //     alati (routeLine ownPortion ≤ rea kogus), seega GREATEST-jääk on korrektne.
  const costAgg = await pg.query<{
    cost_rows: string
    cogs: string
    goods_gross: string
    cogs_own_actual: string
    cogs_own_units: string
    feed: string
    invoice: string
    estimated: string
  }>(
    `WITH own_sale AS (
       SELECT batch_id AS order_id, variant_id,
              SUM(ABS(delta))::int                                   AS own_units,
              SUM(ABS(delta) * COALESCE(unit_cost_net_cents,0))::bigint AS own_cogs
         FROM xl_stock_movement
        WHERE reason = 'sale' AND undone_at IS NULL
        GROUP BY batch_id, variant_id
     )
     SELECT count(*)                                                  AS cost_rows,
            COALESCE(SUM(
              COALESCE(os.own_cogs,0)
              + GREATEST(lc.quantity - COALESCE(os.own_units,0), 0) * COALESCE(lc.cost_net_cents,0)
            ),0)                                                      AS cogs,
            COALESCE(SUM(lc.sell_gross_cents * lc.quantity),0)        AS goods_gross,
            COALESCE(SUM(COALESCE(os.own_cogs,0)),0)                  AS cogs_own_actual,
            COALESCE(SUM(LEAST(COALESCE(os.own_units,0), lc.quantity)),0) AS cogs_own_units,
            COUNT(*) FILTER (WHERE lc.cost_source = 'feed')           AS feed,
            COUNT(*) FILTER (WHERE lc.cost_source = 'invoice')        AS invoice,
            COUNT(*) FILTER (WHERE lc.cost_source IS NULL
                               OR lc.cost_source NOT IN ('feed','invoice')
                               OR lc.estimated = true)                AS estimated
       FROM xl_order_line_cost lc
       JOIN "order" o ON o.id = lc.order_id
       LEFT JOIN own_sale os ON os.order_id = lc.order_id AND os.variant_id = lc.variant_id
      WHERE o.created_at >= $1 AND o.created_at < $2
        AND COALESCE(o.is_draft_order,false) = false`,
    [fromIso, toIso]
  )
  const ca = costAgg.rows[0]
  const cogs = cents(ca?.cogs)
  const cogsOwnActual = cents(ca?.cogs_own_actual)
  const cogsOwnUnits = Number(ca?.cogs_own_units || 0)
  const costGoodsGross = cents(ca?.goods_gross)
  const costRows = Number(ca?.cost_rows || 0)
  const costSource = {
    feed: Number(ca?.feed || 0),
    invoice: Number(ca?.invoice || 0),
    estimated: Number(ca?.estimated || 0),
  }
  // Kaupade neto (marginaali alus) — kuluridade bruto-müük neto'ks KM-määraga.
  const goodsNet = Math.round(costGoodsGross / (1 + vatRate / 100))
  const marginEur = goodsNet - cogs
  const marginPct = goodsNet > 0 ? Math.round((marginEur / goodsNet) * 1000) / 10 : 0

  // Katvus-kontroll: kuluridade müük vs tellimuste kaubad — lahknevus → read ilma ostuhinnata.
  if (sItemsGross > 0) {
    const covDiff = sItemsGross - costGoodsGross
    const covPct = (covDiff / sItemsGross) * 100
    if (covPct > 2) {
      // KOLLANE — info-hoiatus (marginaal võib olla üle hinnatud, ei ole raha-viga).
      warnings.push(
        `Ostuhinna katvus puudulik: ${covPct.toFixed(1)}% müügist ilma kulureata (kaubad ${sItemsGross} vs kulu-müük ${costGoodsGross} senti) — marginaal üle hinnatud`
      )
    }
  }
  if (costSource.estimated > 0) {
    // KOLLANE — hinnangulised kulud on info-hoiatus, mitte päris probleem.
    warnings.push(`${costSource.estimated} kulurida hinnangulist (≈) — ostuhind pole tellimuse-hetke päris`)
  }

  // ── TAGASTUSED ──────────────────────────────────────────────────────────
  const retCount = await pg.query<{ c: string }>(
    `SELECT count(*) AS c FROM return r WHERE r.created_at >= $1 AND r.created_at < $2`,
    [fromIso, toIso]
  )
  const returnsCount = Number(retCount.rows[0]?.c || 0)

  const retValue = await pg.query<{ v: string }>(
    `SELECT COALESCE(SUM(lc.sell_gross_cents * ri.quantity),0) AS v
       FROM return r
       JOIN return_item ri ON ri.return_id = r.id
       LEFT JOIN xl_order_line_cost lc ON lc.line_item_id = ri.item_id
      WHERE r.created_at >= $1 AND r.created_at < $2`,
    [fromIso, toIso]
  )
  const returnsValueGross = cents(retValue.rows[0]?.v)

  const reasonsRows = await pg.query<{ reason_code: string; c: string }>(
    `SELECT COALESCE(rr.reason_code,'muu') AS reason_code, count(*) AS c
       FROM xl_return_reason rr
      WHERE rr.created_at >= $1 AND rr.created_at < $2
      GROUP BY 1`,
    [fromIso, toIso]
  )
  const reasonMap = new Map(reasonsRows.rows.map((r) => [r.reason_code, Number(r.c)]))
  const reasons: { code: string; count: number }[] = RETURN_REASON_CODES.map((code) => ({
    code: code as string,
    count: reasonMap.get(code) || 0,
  }))
  // Tundmatud koodid (kui reason-taksonoomia on muutunud) — lisa lõppu, et mitte kaotada.
  for (const [code, count] of reasonMap) {
    if (!RETURN_REASON_CODES.includes(code as any)) reasons.push({ code, count })
  }
  // BUG 3 (Tarmo 2026-12-27): põhjusega-ridade summa võib olla < tagastuste arv (tagastus ilma
  // xl_return_reason-kirjeta). Lisa "Põhjus puudub: N" rida → Σ(põhjused) == tagastuste arv (klapib).
  const reasonsSum = reasons.reduce((s, r) => s + r.count, 0)
  const noReasonCount = Math.max(0, returnsCount - reasonsSum)
  if (noReasonCount > 0) reasons.push({ code: "puudub", count: noReasonCount })

  const cnRows = await pg.query<{ c: string }>(
    `SELECT count(*) AS c FROM credit_note_number WHERE issued_at >= $1 AND issued_at < $2`,
    [fromIso, toIso]
  )
  const creditNotes = Number(cnRows.rows[0]?.c || 0)

  const refundRows = await pg.query<{ status: string; amt: string }>(
    `SELECT status, COALESCE(SUM(amount_cents),0) AS amt
       FROM montonio_refund
      WHERE created_at >= $1 AND created_at < $2
      GROUP BY status`,
    [fromIso, toIso]
  )
  let refunded = 0
  let refundPending = 0
  let refundFailed = 0
  for (const r of refundRows.rows) {
    const amt = cents(r.amt)
    if (r.status === "confirmed") refunded += amt
    else if (r.status === "pending") refundPending += amt
    else if (r.status === "failed") refundFailed += amt
  }
  // Per-rida nimekiri "Lahenda" nupu jaoks (käsitsi-hüvitis, pangaülekanne).
  const failedRows = await pg.query<{ id: string; display_id: number | null; amount_cents: string; created_at: string }>(
    `SELECT mr.idempotency_key AS id, o.display_id, mr.amount_cents, mr.created_at
       FROM montonio_refund mr
       LEFT JOIN "order" o ON o.id = mr.order_id
      WHERE mr.status = 'failed' AND mr.created_at >= $1 AND mr.created_at < $2
      ORDER BY mr.created_at`,
    [fromIso, toIso]
  )
  const refundFailedList = failedRows.rows.map((r) => ({
    id: String(r.id),
    displayId: r.display_id != null ? Number(r.display_id) : null,
    amountCents: cents(r.amount_cents),
    createdAt: new Date(r.created_at).toISOString(),
  }))
  if (refundFailed > 0) {
    // PUNANE — raha (ebaõnnestunud tagastusmakse). Laheneb "Lahenda"-ga (käsitsi-hüvitis).
    problems.push(`${formatCentsPlain(refundFailed)} tagastusmakset EBAÕNNESTUS (status=failed) — vajab käsitlust`)
  }

  const pctOfSales = sGrandTotal > 0 ? Math.round((returnsValueGross / sGrandTotal) * 1000) / 10 : 0

  // ── KAUBA SAATUS (dispositsioon) ─────────────────────────────────────────
  const dispRows = await pg.query<{ disposition: string | null; returns: string; tk: string; cost: string }>(
    `SELECT rv.disposition AS disposition,
            count(DISTINCT rv.return_id)                       AS returns,
            COALESCE(SUM(ri.quantity),0)                       AS tk,
            COALESCE(SUM(lc.cost_net_cents * ri.quantity),0)   AS cost
       FROM xl_return_review rv
       JOIN return r          ON r.id = rv.return_id
       LEFT JOIN return_item ri         ON ri.return_id = rv.return_id
       LEFT JOIN xl_order_line_cost lc  ON lc.line_item_id = ri.item_id
      WHERE r.created_at >= $1 AND r.created_at < $2
      GROUP BY rv.disposition`,
    [fromIso, toIso]
  )
  const dispMap = new Map<string, { returns: number; tk: number; costNet: number }>()
  for (const d of dispRows.rows) {
    const key = d.disposition || "määramata"
    dispMap.set(key, { returns: Number(d.returns || 0), tk: Number(d.tk || 0), costNet: cents(d.cost) })
  }
  const dispositionRows = [...DISPOSITION_CODES, "määramata"].map((code) => ({
    code,
    returns: dispMap.get(code)?.returns || 0,
    tk: dispMap.get(code)?.tk || 0,
    costNet: dispMap.get(code)?.costNet || 0,
  }))

  // ── OUTLET ───────────────────────────────────────────────────────────────
  const outlet = dispositionRows.find((d) => d.code === "outlet")
  const writeOff = dispositionRows.find((d) => d.code === "praak")?.costNet || 0

  // Edasimüügi-tulu: Outlet-kuulutused, mis MÜÜDI sel perioodil (sold_at vahemikus).
  // order.placed hook märgib sold_at + resale_gross_cents, kui Outlet-toode müüakse.
  // Tabel võib puududa (enne migration 033) → resaleRevenue jääb null (jälgimatu).
  // COGS allika-ühikutele proportsionaalselt algse müügihinnaga (HARD RULE #5 — vt allocateProportional).
  let resaleRevenue: number | null = null
  let resaleCount = 0
  let resaleCogs = 0
  try {
    const sold = await pg.query(
      `SELECT l.outlet_product_id, l.resale_gross_cents,
              COALESCE(SUM(s.original_cost_net_cents), 0) AS src_cost
         FROM xl_outlet_listing l
         LEFT JOIN xl_outlet_listing_source s ON s.listing_id = l.outlet_product_id
        WHERE l.sold_at >= $1 AND l.sold_at < $2 AND l.undone_at IS NULL
        GROUP BY l.outlet_product_id, l.resale_gross_cents`,
      [fromIso, toIso]
    )
    resaleRevenue = 0
    for (const r of sold.rows) {
      resaleRevenue += cents(r.resale_gross_cents)
      resaleCogs += cents(r.src_cost)
      resaleCount += 1
    }
  } catch {
    resaleRevenue = null // tabel puudub (vana DB) → jälgimatu, ära valeta arvu
    resaleCount = 0
    resaleCogs = 0
  }

  // ── LAO JÄÄKVÄÄRTUS (2e) ────────────────────────────────────────────────
  // Oma lao praegune väärtus: Σ(qty_on_hand × kaalutud-keskmine soetushind), KM-ta, sentides.
  // asOf='current' AUSALT: xl_stock_cost on JOOKSEV tuletatud seis (mitte kuu-lõpu snapshot) —
  // jääkväärtus on bilansi-kirje, EI lähe neto-tulemusse (ei ole kuu kulu/tulu). HARD RULE #16.
  const invAgg = await pg.query<{ value_net: string; units: string; skus: string }>(
    `SELECT COALESCE(SUM(qty_on_hand * avg_cost_net_cents),0) AS value_net,
            COALESCE(SUM(qty_on_hand),0)                      AS units,
            COUNT(*) FILTER (WHERE qty_on_hand > 0)           AS skus
       FROM xl_stock_cost`
  )
  const inv = invAgg.rows[0]
  const inventoryValueNet = cents(inv?.value_net)
  const inventoryUnits = Number(inv?.units || 0)
  const inventorySkus = Number(inv?.skus || 0)

  // ── NETO (Tarmo 2026-12-27, BUG 2 — valem parandatud) ──────────────────────
  // VANA (vale): netTotal = marginaal − raha-tagastatud − praak → luges tagastatud raha TÄIS-kahjumiks,
  //   kuigi kaup tuleb tagasi (laovaru ei kao). Üle-arvestas kahju.
  // ÕIGE (Tarmo):
  //   neto müük     = kaupade neto müük − kreeditarved (KM-ta)         [tagastus vähendab müüki]
  //   neto ostuhind = ostuhind − tagasitulnud kauba ostuhind           [tagasitulnud kaup lahkub COGS-ist]
  //   TULEMUS       = neto müük − neto ostuhind − praak (− tagastuse tarnekulu, kui teada)
  //
  // Kreeditarvete neto = tagastatud kauba MÜÜGIväärtus (sell_gross) neto'ks (ÜKS allikas returnsValueGross).
  // Tagasitulnud kauba ostuhind = KÕIK dispositsiooniga tagastused (restock+outlet+remont+praak+tarnijale);
  //   praak sisaldub siin (kaup tuli füüsiliselt tagasi), AGA lahutatakse TULEMUSEST eraldi "− praak" reaga →
  //   kontrollitud: praak-toode = −kulu (müük tühjus, kaup hävib), restock-toode = 0 (müük tühjus, kaup laos).
  //   "määramata" (veel hindamata) EI arvestata tagasituleku sisse (konservatiivne — alles hindamisel).
  const creditNet = Math.round(returnsValueGross / (1 + vatRate / 100))
  const returnedGoodsCost = dispositionRows
    .filter((d) => d.code !== "määramata")
    .reduce((s, d) => s + d.costNet, 0)
  const returnShipping = 0 // tagastuse tarnekulu — pole veel jälgitav (tulevikus xl_return_review väli)

  // TARNE (Tarmo 2027-01-02, Decision 1) — MITTE pass-through (klient 4,99 € < VEVOR ~10 €):
  //  • Kliendi tarnetasu = TULU (eraldi rida). shippingGross on KM-ga (order.shipping_total) → neto.
  //  • Tarnija tarnetasu = KULU (eraldi rida "tarnija tarnekulu"). Efektiivne (Σ arved − Σ kreedit) on
  //    rollitud xl_supplier_order.invoice_shipping_cents-i; summeeri perioodis LAEKUNUD arvetelt
  //    (sama ankur kui osturaamat — invoice_received_at). Hinnavalemit EI muudeta (toote cost_net puutumata).
  const shippingRevenueNet = Math.round(sShippingGross / (1 + vatRate / 100))
  // (a) PÄRIS arve (✓): Σ invoice_shipping_cents, ankur invoice_received_at perioodis.
  let supplierShippingActual = 0
  try {
    const shipR = await pg.query<{ ship: string }>(
      `SELECT COALESCE(SUM(invoice_shipping_cents), 0)::bigint AS ship
         FROM xl_supplier_order
        WHERE invoice_no IS NOT NULL
          AND invoice_received_at >= $1 AND invoice_received_at < $2`,
      [fromIso, toIso]
    )
    supplierShippingActual = cents(shipR.rows[0]?.ship)
  } catch {
    supplierShippingActual = 0 // tabel puudub → 0 (degrade-safe)
  }
  // (b) HINNANG (≈): perioodi tellimused (created_at), millel EI ole veel tarnija-arvet, ×
  //     efektiivne tarnetasu-hinnang per tarnija (XL Admin override → yaml). Tarnija-agnostiline:
  //     distinct (order_id, supplier_slug) xl_order_line_cost-ist, välja need, millel arve juba olemas.
  let supplierShippingEstimated = 0
  try {
    const estR = await pg.query<{ supplier_slug: string; n: string }>(
      `WITH os AS (
         SELECT DISTINCT lc.order_id, lc.supplier_slug
           FROM xl_order_line_cost lc
           JOIN "order" o ON o.id = lc.order_id
          WHERE o.created_at >= $1 AND o.created_at < $2
            AND COALESCE(o.is_draft_order, false) = false
            AND lc.supplier_slug IS NOT NULL
       )
       SELECT os.supplier_slug, COUNT(*) AS n
         FROM os
        WHERE NOT EXISTS (
          SELECT 1 FROM xl_supplier_order so
           WHERE so.order_id = os.order_id AND so.supplier_slug = os.supplier_slug
             AND so.invoice_no IS NOT NULL
        )
        GROUP BY os.supplier_slug`,
      [fromIso, toIso]
    )
    for (const r of estR.rows) {
      const eff = await getEffectiveShippingEur(pg, r.supplier_slug)
      if (eff.eur != null) {
        supplierShippingEstimated += Math.round(eff.eur * 100) * Number(r.n || 0)
      }
    }
  } catch {
    supplierShippingEstimated = 0 // tabel puudub / viga → 0 (degrade-safe; päris-arve jääb kehtima)
  }
  const supplierShippingCost = supplierShippingActual + supplierShippingEstimated

  const netSales = goodsNet - creditNet
  const netCogs = cogs - returnedGoodsCost
  const netTotal = netSales - netCogs - writeOff - returnShipping + shippingRevenueNet - supplierShippingCost

  return {
    period: { from: fromIso, to: toIso },
    currency,
    generatedAt: new Date().toISOString(),
    sales: {
      orders: orderCount,
      itemsGross: sItemsGross,
      shippingGross: sShippingGross,
      grandTotal: sGrandTotal,
      net: sNet,
      vat: sVat,
      vatRate,
      goodsNet,
      cogs,
      cogsOwnActual,
      cogsOwnUnits,
      costRows,
      costSource,
      marginEur,
      marginPct,
    },
    inventory: {
      valueNet: inventoryValueNet,
      units: inventoryUnits,
      skus: inventorySkus,
      asOf: "current" as const,
    },
    returns: {
      count: returnsCount,
      valueGross: returnsValueGross,
      pctOfSales,
      reasons,
      creditNotes,
      refunded,
      refundPending,
      refundFailed,
      refundFailedList,
    },
    dispositions: { rows: dispositionRows },
    outlet: {
      placements: outlet?.tk || 0,
      originalCost: outlet?.costNet || 0,
      resaleRevenue, // arv = edasimüügi-tulu (müüdud Outlet-kuulutused sel perioodil); null = tabel puudub
      resaleCount,
      resaleCogs,
    },
    net: {
      goodsNet,
      creditNet,
      netSales,
      cogs,
      returnedGoodsCost,
      netCogs,
      writeOff,
      returnShipping,
      shippingRevenueNet,
      supplierShippingCost,
      supplierShippingEstimated,
      total: netTotal,
      salesMargin: marginEur,
      refunded,
    },
    control: {
      // ok = ükski PUNANE probleem puudub (kollased hoiatused ei murra ok-i).
      ok: problems.length === 0,
      status: problems.length > 0 ? "red" : warnings.length > 0 ? "yellow" : "green",
      problems,
      warnings,
    },
  }
}

// Minimaalne sent→€ string AINULT Telegrami/log-tekstile (mitte UI). UI kasutab formatPrice'i.
function formatCentsPlain(c: number): string {
  return `${(c / 100).toFixed(2)} €`
}

export { formatCentsPlain }
