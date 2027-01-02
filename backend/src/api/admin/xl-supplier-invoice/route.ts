/**
 * /admin/xl-supplier-invoice — Moodul 3 "Tarnija arve": salvesta ostuarve + jaota ridadele.
 *
 * GET  ?order_id=...
 *   → { ok, buyer_vat_id, suppliers: [{ supplier_slug, name, vat_id, reverse_charge,
 *        invoice_no, invoice_net_cents, invoice_shipping_cents, invoice_received_at, invoice_by,
 *        line_count, invoiced_line_count, documents: [...] }] }
 *   Loetleb tellimuses esinevad tarnijad (xl_order_line_cost järgi) + nende arve-olek + KM-profiil +
 *   DOKUMENDID (xl_supplier_document — arved + kreeditarved, originaalvaluuta + kurss + EUR).
 *   vat_id = TARNIJA ENDA KMKR. buyer_vat_id = MEIE (ostja) KMKR (getCompanyInfo) pöördmaks-märkel.
 *
 * POST — KAKS vormi:
 *   (A) DOKUMENDIPÕHINE (Tarmo 2027-01-02, eelistatud): { order_id, supplier_slug, doc_type (arve/
 *       kreedit = "invoice"/"credit_note"), doc_no, doc_date?, currency?, fx_rate?,
 *       net_original_cents?, shipping_original_cents?, discount_original_cents?, ref_doc_no? }
 *       → salvesta dokument (xl_supplier_document) → efektiivne kulu = Σ arved − Σ kreedit (EUR) →
 *         jaota ridadele → uuenda xl_supplier_order koondik. Üks tellimus → mitu arvet + kreeditarveid.
 *   (B) LEGACY EUR (vana admin-UI, ühilduvus): { order_id, supplier_slug, invoice_net_cents,
 *       invoice_shipping_cents?, invoice_no? } → apportion + UPSERT xl_supplier_order (ühe-valuuta EUR).
 *   Mõlemad: invoice_net_cents = TOODETE neto (KM-ta). Tarne eraldi (ei lähe cost_net-i).
 *   KM 0% pöördmaksustamine = tarnija-konstant (getSupplierTax), mitte sisend.
 *
 * Tarnija-agnostiline (HARD #5); DB-write runtime (EI vaja stack-luku — normaalne app-write).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { listSuppliers, getSupplierTax, getSupplierPricing } from "../../../lib/supplier-info.js"
import { apportionSupplierInvoice } from "../../../lib/order-invoice-apportion.js"
import { recordDocumentAndRecompute, type SupplierDocType } from "../../../lib/supplier-document.js"
import { getCompanyInfo } from "../../../lib/company-info.js"
import { notifyTelegram } from "../../../lib/telegram.js"

function makeClient(): Client {
  if (process.env.DATABASE_URL) return new Client({ connectionString: process.env.DATABASE_URL })
  return new Client({
    host: process.env.PGHOST || "localhost",
    port: Number(process.env.PGPORT) || 5435,
    user: process.env.PGUSER || "xlmarket",
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || "xlmarket",
  })
}

function validSupplierSlugs(): Set<string> {
  return new Set(listSuppliers().map((s) => s.slug))
}

function supplierName(slug: string): string {
  return listSuppliers().find((s) => s.slug === slug)?.name || slug.toUpperCase()
}

interface ProCheck {
  expected_net_cents: number
  diff_pct: number
  implied_discount_pct: number | null
}

/**
 * Moodul 4 PRO-% kontroll (mitte-blokeeriv): tegelik ostuhind (arve/efektiivne neto) vs valem
 * (MAP÷(1+source_vat)×(1−discount) = snapshot feed_cost_net). Hälve > läve → Telegram. Ei kukuta vastust.
 * Jagatud legacy + dokumendipõhise tee vahel (üks transform).
 */
async function proCheckAndNotify(
  c: Client,
  orderId: string,
  supplierSlug: string,
  netCents: number,
  invoiceNo: string | null
): Promise<ProCheck | null> {
  try {
    const expR = await c.query(
      `SELECT COALESCE(SUM(COALESCE(feed_cost_net_cents, cost_net_cents, 0) * COALESCE(quantity, 1)), 0)::bigint AS expected
         FROM xl_order_line_cost
        WHERE order_id = $1 AND supplier_slug = $2`,
      [orderId, supplierSlug]
    )
    const expectedNetCents = Number(expR.rows[0]?.expected || 0)
    if (expectedNetCents <= 0) return null
    const diffPct = ((netCents - expectedNetCents) / expectedNetCents) * 100
    const pricing = getSupplierPricing(supplierSlug)
    const assumedDisc = pricing?.discount_value ?? null
    // actual = expected × (1−d_actual)/(1−d_assumed) → d_actual = 1 − (actual/expected)(1−d_assumed)
    const impliedDisc =
      assumedDisc != null && assumedDisc < 1 ? 1 - (netCents / expectedNetCents) * (1 - assumedDisc) : null
    const proCheck: ProCheck = {
      expected_net_cents: expectedNetCents,
      diff_pct: Math.round(diffPct * 100) / 100,
      implied_discount_pct: impliedDisc != null ? Math.round(impliedDisc * 1000) / 10 : null,
    }
    const diffPctMax = Number(process.env.INVOICE_PRO_CHECK_PCT) || 1
    if (Math.abs(diffPct) > diffPctMax) {
      const sign = diffPct > 0 ? "+" : ""
      await notifyTelegram(
        `💸⚠️ PRO % ei klapi — ${supplierName(supplierSlug)} arve${invoiceNo ? ` ${invoiceNo}` : ""}:\n` +
          `• Tellimus: ${orderId}\n` +
          `• Valemi neto (eeldus): ${(expectedNetCents / 100).toFixed(2)} €\n` +
          `• Arve neto (tegelik): ${(netCents / 100).toFixed(2)} €\n` +
          `• Hälve: ${sign}${proCheck.diff_pct.toFixed(2)} % (lävi ±${diffPctMax} %)` +
          `${
            proCheck.implied_discount_pct != null
              ? `\n• Tuletatud allahindlus ≈ ${proCheck.implied_discount_pct.toFixed(1)} %` +
                `${assumedDisc != null ? ` (eeldus ${(assumedDisc * 100).toFixed(1)} %)` : ""}`
              : ""
          }\n→ Kontrolli PRO-taset ja source_vat eeldust.`
      ).catch(() => {})
    }
    return proCheck
  } catch {
    return null // PRO-kontroll parim-pingutus — ei mõjuta arve salvestust
  }
}

export async function GET(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  const actor = (req as any).auth_context?.actor_id
  if (!actor) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const orderId = String((req.query || {})["order_id"] || "").trim()
  if (!orderId) {
    res.status(400).json({ ok: false, error: "order_id required" })
    return
  }

  const c = makeClient()
  await c.connect()
  try {
    // Tellimuses esinevad tarnijad + ridade arv + juba-arvega ridade arv (xl_order_line_cost).
    const linesR = await c.query(
      `SELECT supplier_slug,
              COUNT(*)                                              AS line_count,
              COUNT(*) FILTER (WHERE invoice_cost_net_cents IS NOT NULL) AS invoiced_line_count
         FROM xl_order_line_cost
        WHERE order_id = $1 AND supplier_slug IS NOT NULL
        GROUP BY supplier_slug`,
      [orderId]
    )
    // Salvestatud arve-read (xl_supplier_order — koondik).
    const invR = await c.query(
      `SELECT supplier_slug, invoice_no, invoice_net_cents, invoice_shipping_cents,
              invoice_received_at, invoice_by
         FROM xl_supplier_order WHERE order_id = $1`,
      [orderId]
    )
    const invBySlug = new Map<string, any>()
    for (const r of invR.rows) invBySlug.set(r.supplier_slug, r)

    // Dokumendid (arved + kreeditarved) — originaalvaluuta + kurss + EUR. Degrade-safe (tabel puudub).
    const docsBySlug = new Map<string, any[]>()
    try {
      const docR = await c.query(
        `SELECT supplier_slug, doc_type, doc_no, doc_date, currency, fx_rate,
                net_original_cents, net_eur_cents, shipping_original_cents, shipping_eur_cents,
                discount_original_cents, discount_eur_cents, ref_doc_no
           FROM xl_supplier_document
          WHERE order_id = $1
          ORDER BY doc_date NULLS LAST, doc_no`,
        [orderId]
      )
      for (const r of docR.rows) {
        const slug = String(r.supplier_slug)
        if (!docsBySlug.has(slug)) docsBySlug.set(slug, [])
        docsBySlug.get(slug)!.push({
          doc_type: r.doc_type,
          doc_no: r.doc_no,
          doc_date: r.doc_date,
          currency: r.currency,
          fx_rate: r.fx_rate != null ? Number(r.fx_rate) : null,
          net_original_cents: Number(r.net_original_cents || 0),
          net_eur_cents: Number(r.net_eur_cents || 0),
          shipping_original_cents: Number(r.shipping_original_cents || 0),
          shipping_eur_cents: Number(r.shipping_eur_cents || 0),
          discount_original_cents: Number(r.discount_original_cents || 0),
          discount_eur_cents: Number(r.discount_eur_cents || 0),
          ref_doc_no: r.ref_doc_no ?? null,
        })
      }
    } catch {
      /* xl_supplier_document puudub (migration 038 jooksmata) → dokumendid tühjad, UI jääb kasutatavaks */
    }

    const suppliers = linesR.rows.map((r) => {
      const slug = String(r.supplier_slug)
      const tax = getSupplierTax(slug) || { vat_id: null, reverse_charge: false }
      const inv = invBySlug.get(slug) || {}
      return {
        supplier_slug: slug,
        name: supplierName(slug),
        vat_id: tax.vat_id, // TARNIJA ENDA KMKR (null kui teadmata) — MITTE meie oma
        reverse_charge: tax.reverse_charge,
        line_count: Number(r.line_count || 0),
        invoiced_line_count: Number(r.invoiced_line_count || 0),
        invoice_no: inv.invoice_no ?? null,
        invoice_net_cents: inv.invoice_net_cents ?? null,
        invoice_shipping_cents: inv.invoice_shipping_cents ?? null,
        invoice_received_at: inv.invoice_received_at ?? null,
        invoice_by: inv.invoice_by ?? null,
        documents: docsBySlug.get(slug) || [],
      }
    })
    // MEIE (ostja) KMKR = ettevõtte-seaded (getCompanyInfo SSoT), pöördmaks-märkel; MITTE tarnija-konstant.
    let buyer_vat_id: string | null = null
    try {
      buyer_vat_id = (await getCompanyInfo(`order=${orderId}`)).vat || null
    } catch {
      buyer_vat_id = null
    }
    res.json({ ok: true, suppliers, buyer_vat_id })
  } catch (e) {
    // Tabel puudub (migration 029/023 jooksmata) → tühi (fail-safe, UI jääb kasutatavaks).
    res.json({ ok: true, suppliers: [], degraded: e instanceof Error ? e.message : "no table" })
  } finally {
    await c.end()
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  const actor = (req as any).auth_context?.actor_id
  if (!actor) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const body = (req.body || {}) as Record<string, unknown>
  const orderId = typeof body.order_id === "string" ? body.order_id.trim() : ""
  const supplierSlug = typeof body.supplier_slug === "string" ? body.supplier_slug.trim() : ""
  const invoiceBy =
    typeof body.invoice_by === "string" && body.invoice_by.trim() ? body.invoice_by.trim().slice(0, 200) : String(actor)

  if (!orderId) {
    res.status(400).json({ ok: false, error: "order_id required" })
    return
  }
  if (!supplierSlug || !validSupplierSlugs().has(supplierSlug)) {
    res.status(400).json({ ok: false, error: `tundmatu supplier_slug: ${supplierSlug || "(tühi)"}` })
    return
  }

  // ───────── vormi tuvastus: doc_type → DOKUMENDIPÕHINE (A); muidu LEGACY EUR (B) ─────────
  const docTypeRaw = typeof body.doc_type === "string" ? body.doc_type.trim() : ""
  const isDocPath = docTypeRaw === "invoice" || docTypeRaw === "credit_note"

  if (isDocPath) {
    const docNo = typeof body.doc_no === "string" ? body.doc_no.trim().slice(0, 120) : ""
    if (!docNo) {
      res.status(400).json({ ok: false, error: "doc_no required (dokumendi number)" })
      return
    }
    const currency = typeof body.currency === "string" && body.currency.trim() ? body.currency.trim() : "EUR"
    const fxRate = body.fx_rate == null ? 1 : Number(body.fx_rate)
    if (!Number.isFinite(fxRate) || fxRate <= 0) {
      res.status(400).json({ ok: false, error: "fx_rate peab olema > 0" })
      return
    }
    const intField = (v: unknown, name: string): number | null => {
      if (v == null) return 0
      const n = Number(v)
      if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) {
        res.status(400).json({ ok: false, error: `${name} peab olema mittenegatiivne täisarv (sendid)` })
        return null
      }
      return n
    }
    const netOrig = intField(body.net_original_cents, "net_original_cents")
    if (netOrig == null) return
    const shipOrig = intField(body.shipping_original_cents, "shipping_original_cents")
    if (shipOrig == null) return
    const discOrig = intField(body.discount_original_cents, "discount_original_cents")
    if (discOrig == null) return
    const docDate = typeof body.doc_date === "string" && body.doc_date.trim() ? body.doc_date.trim().slice(0, 10) : null
    const refDocNo = typeof body.ref_doc_no === "string" && body.ref_doc_no.trim() ? body.ref_doc_no.trim().slice(0, 120) : null

    const c = makeClient()
    await c.connect()
    try {
      await c.query("BEGIN")
      const result = await recordDocumentAndRecompute(c, {
        order_id: orderId,
        supplier_slug: supplierSlug,
        doc_type: docTypeRaw as SupplierDocType,
        doc_no: docNo,
        doc_date: docDate,
        currency,
        fx_rate: fxRate,
        net_original_cents: netOrig,
        shipping_original_cents: shipOrig,
        discount_original_cents: discOrig,
        ref_doc_no: refDocNo,
        created_by: invoiceBy,
      })
      await c.query("COMMIT")

      // PRO-% kontroll EFEKTIIVSE neto peal (pärast COMMIT'i, mitte-blokeeriv).
      const proCheck = await proCheckAndNotify(
        c,
        orderId,
        supplierSlug,
        result.effective.effective_net_cents,
        result.effective.latest_invoice_no
      )

      res.json({
        ok: true,
        apportion: result.apportion,
        effective: result.effective,
        pro_check: proCheck,
        supplier: {
          supplier_slug: supplierSlug,
          invoice_no: result.effective.latest_invoice_no,
          invoice_net_cents: result.effective.effective_net_cents,
          invoice_shipping_cents: result.effective.effective_shipping_cents,
        },
      })
    } catch (e) {
      try {
        await c.query("ROLLBACK")
      } catch {
        /* ignore */
      }
      const msg = e instanceof Error ? e.message : "dokument save failed"
      const code = /kulurida ei leitud|fx_rate/.test(msg) ? 400 : 500
      res.status(code).json({ ok: false, error: msg })
    } finally {
      await c.end()
    }
    return
  }

  // ───────── LEGACY EUR tee (vana admin-UI ühilduvus) ─────────
  const invoiceNo =
    typeof body.invoice_no === "string" && body.invoice_no.trim() ? body.invoice_no.trim().slice(0, 120) : null
  const netRaw = Number(body.invoice_net_cents)
  const shipRaw = body.invoice_shipping_cents == null ? 0 : Number(body.invoice_shipping_cents)

  if (!Number.isFinite(netRaw) || !Number.isInteger(netRaw) || netRaw < 0) {
    res.status(400).json({ ok: false, error: "invoice_net_cents peab olema mittenegatiivne täisarv (sendid)" })
    return
  }
  if (!Number.isFinite(shipRaw) || !Number.isInteger(shipRaw) || shipRaw < 0) {
    res.status(400).json({ ok: false, error: "invoice_shipping_cents peab olema mittenegatiivne täisarv (sendid)" })
    return
  }

  const c = makeClient()
  await c.connect()
  try {
    await c.query("BEGIN")
    // 1) Jaota toodete neto ridadele (cost_source='invoice'). 0 rida → viskab → ROLLBACK + 400.
    const apportion = await apportionSupplierInvoice(c, orderId, supplierSlug, netRaw)
    // 2) UPSERT xl_supplier_order arve-väljad (arve-dokumendi SSoT). Row võib puududa → INSERT.
    const id = `xlso_${orderId}_${supplierSlug}`.slice(0, 120)
    await c.query(
      `INSERT INTO xl_supplier_order
         (id, order_id, supplier_slug, invoice_no, invoice_net_cents, invoice_shipping_cents,
          invoice_received_at, invoice_by)
       VALUES ($1,$2,$3,$4,$5,$6, now(), $7)
       ON CONFLICT (order_id, supplier_slug) DO UPDATE SET
         invoice_no             = EXCLUDED.invoice_no,
         invoice_net_cents      = EXCLUDED.invoice_net_cents,
         invoice_shipping_cents = EXCLUDED.invoice_shipping_cents,
         invoice_received_at    = now(),
         invoice_by             = EXCLUDED.invoice_by,
         updated_at             = now()`,
      [id, orderId, supplierSlug, invoiceNo, netRaw, shipRaw, invoiceBy]
    )
    await c.query("COMMIT")

    const proCheck = await proCheckAndNotify(c, orderId, supplierSlug, netRaw, invoiceNo)

    res.json({
      ok: true,
      apportion,
      pro_check: proCheck,
      supplier: {
        supplier_slug: supplierSlug,
        invoice_no: invoiceNo,
        invoice_net_cents: netRaw,
        invoice_shipping_cents: shipRaw,
      },
    })
  } catch (e) {
    try {
      await c.query("ROLLBACK")
    } catch {
      /* ignore */
    }
    const msg = e instanceof Error ? e.message : "invoice save failed"
    const code = /kulurida ei leitud/.test(msg) ? 400 : 500
    res.status(code).json({ ok: false, error: msg })
  } finally {
    await c.end()
  }
}
