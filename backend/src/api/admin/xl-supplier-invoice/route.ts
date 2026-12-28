/**
 * /admin/xl-supplier-invoice — Moodul 3 "Tarnija arve": salvesta ostuarve summa + jaota ridadele.
 *
 * GET  ?order_id=...
 *   → { ok, buyer_vat_id, suppliers: [{ supplier_slug, name, vat_id, reverse_charge,
 *        invoice_no, invoice_net_cents, invoice_shipping_cents, invoice_received_at, invoice_by,
 *        line_count, invoiced_line_count }] }
 *   Loetleb tellimuses esinevad tarnijad (xl_order_line_cost järgi) + nende arve-olek + KM-profiil.
 *   vat_id = TARNIJA ENDA KMKR (null kui teadmata). buyer_vat_id = MEIE (ostja) KMKR ettevõtte-seadetest
 *   (getCompanyInfo) — pöördmaksustamise märkel kuvatakse OSTJA KMKR, MITTE tarnija-konstant.
 *
 * POST { order_id, supplier_slug, invoice_net_cents, invoice_shipping_cents?, invoice_no?, invoice_by? }
 *   → TRANSAKTSIOON: apportionSupplierInvoice (jaota toodete neto ridadele, cost_source='invoice')
 *     + UPSERT xl_supplier_order arve-väljad. → { ok, apportion, supplier }
 *   invoice_net_cents = TOODETE neto (KM-ta). invoice_shipping_cents = tarne neto (eraldi, ei lähe cost_net-i).
 *   KM 0% pöördmaksustamine on tarnija-konstant (getSupplierTax), mitte sisend.
 *
 * Tarnija-agnostiline (HARD #5): supplier_slug valideeritakse listSuppliers vastu; KM-profiil
 * getSupplierTax SSoT-ist. DB-write runtime (EI vaja stack-luku, HARD #9 — normaalne app-write).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { listSuppliers, getSupplierTax, getSupplierPricing } from "../../../lib/supplier-info.js"
import { apportionSupplierInvoice } from "../../../lib/order-invoice-apportion.js"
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
    // Salvestatud arve-read (xl_supplier_order).
    const invR = await c.query(
      `SELECT supplier_slug, invoice_no, invoice_net_cents, invoice_shipping_cents,
              invoice_received_at, invoice_by
         FROM xl_supplier_order WHERE order_id = $1`,
      [orderId]
    )
    const invBySlug = new Map<string, any>()
    for (const r of invR.rows) invBySlug.set(r.supplier_slug, r)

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
  const invoiceNo =
    typeof body.invoice_no === "string" && body.invoice_no.trim() ? body.invoice_no.trim().slice(0, 120) : null
  const invoiceBy =
    typeof body.invoice_by === "string" && body.invoice_by.trim() ? body.invoice_by.trim().slice(0, 200) : String(actor)

  const netRaw = Number(body.invoice_net_cents)
  const shipRaw = body.invoice_shipping_cents == null ? 0 : Number(body.invoice_shipping_cents)

  if (!orderId) {
    res.status(400).json({ ok: false, error: "order_id required" })
    return
  }
  if (!supplierSlug || !validSupplierSlugs().has(supplierSlug)) {
    res.status(400).json({ ok: false, error: `tundmatu supplier_slug: ${supplierSlug || "(tühi)"}` })
    return
  }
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
    // Moodul 4: OODATAV neto valemist (MAP ÷ (1+source_vat) × (1−discount)) = snapshot feed_cost_net.
    //   Σ(per-ühik × kogus) selle (order, supplier) ridadel. Võrdlus allpool (pärast COMMIT'i).
    const expR = await c.query(
      `SELECT COALESCE(SUM(COALESCE(feed_cost_net_cents, cost_net_cents, 0) * COALESCE(quantity, 1)), 0)::bigint AS expected
         FROM xl_order_line_cost
        WHERE order_id = $1 AND supplier_slug = $2`,
      [orderId, supplierSlug]
    )
    const expectedNetCents = Number(expR.rows[0]?.expected || 0)
    // 2) UPSERT xl_supplier_order arve-väljad (arve-dokumendi SSoT). Row võib puududa (Telli-tarnijalt
    //    vahele jäetud) → INSERT. id sama skeem kui moodul 1.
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

    // Moodul 4 (Tarmo 2026-12-28): PRO-% kontroll. Tegelik ostuhind (arve neto) vs valem
    //   (MAP÷(1+source_vat)×(1−discount)). Hälve > läve (vaikimisi 1%) → Telegram "PRO % ei klapi".
    //   Tuletab TEGELIKU allahindluse (eeldusel source_vat on õige), et PRO-taseme triivi näha.
    //   Tarnija-agnostiline: assumed discount getSupplierPricing SSoT-ist, EI kõvakodeeri 0.05.
    //   Mitte-blokeeriv (arve on juba salvestatud); Telegram-viga ei kukuta vastust.
    const diffPctMax = Number(process.env.INVOICE_PRO_CHECK_PCT) || 1
    let proCheck: { expected_net_cents: number; diff_pct: number; implied_discount_pct: number | null } | null = null
    try {
      if (expectedNetCents > 0) {
        const diffPct = ((netRaw - expectedNetCents) / expectedNetCents) * 100
        const pricing = getSupplierPricing(supplierSlug)
        const assumedDisc = pricing?.discount_value ?? null
        // actual = expected × (1−d_actual)/(1−d_assumed) → d_actual = 1 − (actual/expected)(1−d_assumed)
        const impliedDisc =
          assumedDisc != null && assumedDisc < 1
            ? 1 - (netRaw / expectedNetCents) * (1 - assumedDisc)
            : null
        proCheck = {
          expected_net_cents: expectedNetCents,
          diff_pct: Math.round(diffPct * 100) / 100,
          implied_discount_pct: impliedDisc != null ? Math.round(impliedDisc * 1000) / 10 : null,
        }
        if (Math.abs(diffPct) > diffPctMax) {
          const sign = diffPct > 0 ? "+" : ""
          await notifyTelegram(
            `💸⚠️ PRO % ei klapi — ${supplierName(supplierSlug)} arve${invoiceNo ? ` ${invoiceNo}` : ""}:\n` +
              `• Tellimus: ${orderId}\n` +
              `• Valemi neto (eeldus): ${(expectedNetCents / 100).toFixed(2)} €\n` +
              `• Arve neto (tegelik): ${(netRaw / 100).toFixed(2)} €\n` +
              `• Hälve: ${sign}${proCheck.diff_pct.toFixed(2)} % (lävi ±${diffPctMax} %)` +
              `${
                proCheck.implied_discount_pct != null
                  ? `\n• Tuletatud allahindlus ≈ ${proCheck.implied_discount_pct.toFixed(1)} %` +
                    `${assumedDisc != null ? ` (eeldus ${(assumedDisc * 100).toFixed(1)} %)` : ""}`
                  : ""
              }\n→ Kontrolli PRO-taset ja source_vat eeldust.`
          ).catch(() => {})
        }
      }
    } catch {
      /* PRO-kontroll parim-pingutus — ei mõjuta arve salvestust */
    }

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
    // "ükski kulurida ei leitud" = sisend-viga (snapshot puudub) → 400; muu → 500.
    const code = /kulurida ei leitud/.test(msg) ? 400 : 500
    res.status(code).json({ ok: false, error: msg })
  } finally {
    await c.end()
  }
}
