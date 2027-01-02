/**
 * /admin/xl-supplier-shipping — tarnija TARNETASU HINNANGU haldus koos AJALOOGA (Tarmo 2027-01-02).
 *
 * Sama muster kui xl-pro-discount (Moodul 4): väärtus `xl_setting` key=shipping_per_order:<tarnija> +
 * iga muudatus `xl_setting_history`. yaml-vaikeväärtus = suppliers.yaml shipping_per_order_net_eur.
 *
 * KAHJUMI-VÄRAV (Tarmo): POST-il arvutame ENNE salvestust, mitu AVALDATUD toodet jääks üksikmüügil
 * kahjumisse uue tarnetasu juures (toote neto-marginaal < tarnija_tarne_neto − kliendi_tarne_neto).
 * Kui count > 0 JA body.confirm ei ole true → 409 + loss-ülevaade (UI näitab + küsib kinnitust).
 * confirm:true → salvesta ikka (teadlik otsus, logitakse reason-i).
 *
 * GET  ?supplier=vevor  → { stored, yaml_default, effective, source, history[], customer_shipping_net, loss_now }
 * POST { supplier, value (EUR ≥0), reason, confirm? } → loss-check → salvesta
 *
 * Väärtused EI ole saladused (äriparameetrid). AINULT seade — HINDU EI MUUDETA (marginaal/aruanne
 * kasutavad hinnangut kohe, päris arve asendab hiljem).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { getSetting, setSetting, listHistory } from "../../../lib/xl-setting.js"
import { listSuppliers, getSupplierShippingEstimate } from "../../../lib/supplier-info.js"
import {
  shippingSettingKey,
  parseEur,
  getEffectiveShippingEur,
  getCustomerShippingNetEur,
  countLossAtShipping,
} from "../../../lib/supplier-shipping.js"

function makeClient(): Client {
  if (process.env.DATABASE_URL) {
    return new Client({ connectionString: process.env.DATABASE_URL })
  }
  return new Client({
    host: process.env.PGHOST || "localhost",
    port: Number(process.env.PGPORT) || 5435,
    user: process.env.PGUSER || "xlmarket",
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || "xlmarket",
  })
}

async function withPg<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = makeClient()
  await c.connect()
  try {
    return await fn(c)
  } finally {
    await c.end()
  }
}

function requireAdmin(req: MedusaRequest, res: MedusaResponse): string | null {
  const actor = (req as any).auth_context?.actor_id
  if (!actor) {
    res.status(401).json({ message: "Authentication required" })
    return null
  }
  return String(actor)
}

function supplierName(slug: string): string | null {
  const s = listSuppliers().find((x) => x.slug === slug)
  return s ? s.name : null
}

async function assertTable(c: Client): Promise<void> {
  const r = await c.query(`SELECT to_regclass('public.xl_setting') IS NOT NULL AS ok`)
  if (!r.rows[0]?.ok) {
    throw new Error("xl_setting tabel puudub — jooksuta scripts/migrations/027-xl-setting.sql")
  }
}

// ── GET ──────────────────────────────────────────────────────────────────────
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const actor = requireAdmin(req, res)
  if (!actor) return
  const supplier = String((req.query as any)?.supplier || "vevor").trim()
  const name = supplierName(supplier)
  if (!name) {
    return res.status(400).json({ message: `Tundmatu tarnija: ${supplier}` })
  }
  try {
    const data = await withPg(async (c) => {
      await assertTable(c)
      const eff = await getEffectiveShippingEur(c, supplier)
      const history = await listHistory(c, shippingSettingKey(supplier), 50)
      const customerNet = await getCustomerShippingNetEur(c)
      // Praegune kahjumi-seis efektiivse hinnangu juures (info; 0 = ohutu).
      let loss_now: { count: number; scanned: number; threshold_net_eur: number } | null = null
      if (eff.eur != null) {
        const lc = await countLossAtShipping(c, { shippingEur: eff.eur, customerShippingNetEur: customerNet, examples: 0 })
        loss_now = { count: lc.count, scanned: lc.scanned, threshold_net_eur: lc.threshold_net_eur }
      }
      return {
        supplier,
        supplier_name: name,
        key: shippingSettingKey(supplier),
        stored: eff.stored,
        stored_num: eff.stored_num,
        yaml_default: eff.yaml_default,
        effective: eff.eur,
        source: eff.source,
        customer_shipping_net: Math.round(customerNet * 100) / 100,
        loss_now,
        history,
      }
    })
    return res.json(data)
  } catch (err: any) {
    res.status(500).json({ message: err.message })
  }
}

// ── POST — loss-check → salvesta ──────────────────────────────────────────────
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const actor = requireAdmin(req, res)
  if (!actor) return
  const body = (req.body ?? {}) as any
  const supplier = String(body.supplier || "vevor").trim()
  if (!supplierName(supplier)) {
    return res.status(400).json({ message: `Tundmatu tarnija: ${supplier}` })
  }
  const value = Number(body.value)
  if (!Number.isFinite(value) || value < 0 || value > 10000) {
    return res.status(400).json({ message: "value peab olema EUR arv 0 ≤ v ≤ 10000 (nt 10 = 10 €)" })
  }
  const confirm = body.confirm === true
  const reason = body.reason ? String(body.reason).slice(0, 500) : null
  try {
    const result = await withPg(async (c) => {
      await assertTable(c)
      // KAHJUMI-VÄRAV: arvuta mitu toodet jääks üksikmüügil kahjumisse UUE tarnetasu juures.
      const loss = await countLossAtShipping(c, { shippingEur: value, examples: 10 })
      if (loss.count > 0 && !confirm) {
        return { __needsConfirm: true as const, loss }
      }
      const valueText = String(value)
      const saved = await setSetting(c, shippingSettingKey(supplier), valueText, {
        changedBy: actor,
        reason: reason || (loss.count > 0 ? `KINNITATUD kahjumi-hoiatusega (${loss.count} toodet)` : null),
      })
      return { __needsConfirm: false as const, loss, saved }
    })
    if (result.__needsConfirm) {
      // 409 = kinnitust vaja; UI näitab loss-ülevaate + "Salvesta ikka" nupu (confirm:true).
      return res.status(409).json({
        ok: false,
        needs_confirm: true,
        message: `${result.loss.count} toodet jääks üksikmüügil kahjumisse selle tarnetasu juures.`,
        loss: result.loss,
      })
    }
    return res.json({
      ok: true,
      supplier,
      loss: result.loss,
      ...result.saved,
      note: "Tarnetasu hinnang salvestatud. Tellimuse-marginaal + kuuaruanne kasutavad seda kohe (≈). Päris arve asendab hinnangu (✓).",
    })
  } catch (err: any) {
    res.status(500).json({ message: err.message })
  }
}
