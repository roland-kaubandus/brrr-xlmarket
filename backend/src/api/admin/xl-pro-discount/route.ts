/**
 * /admin/xl-pro-discount — Moodul 4: tarnija PRO-allahindluse haldus koos AJALOOGA.
 *
 * MIKS: VEVOR PRO edasimüüja-allahindlus (praegu 5%, vahemik 2%..15%) muutub ajas.
 * Tarmo peab saama seda muuta ILMA koodi/yaml-i puutumata (HARD #6 — masin+undo, mitte
 * käsitsi deploy). Väärtus salvestatakse `xl_setting` key='pro_discount:<tarnija>' +
 * iga muudatus `xl_setting_history` (SSoT lib/xl-setting.ts). Hinnamootor (pipeline-reprice)
 * loeb selle väärtuse ja kasutab discountOverride'ina → järgmine reprice rakendab.
 *
 * NB: see route AINULT salvestab seade. HINDU EI MUUDETA siit — reprice on ainus
 * autoriteetne hinna-kirjutaja (ja nõuab Tarmo GO + stack-lukku). Seade muutmine on
 * ohutu: mõjub alles järgmisel reprice'il.
 *
 * GET  ?supplier=vevor  → { stored, yaml_default, effective, source, history[] }
 * POST { supplier, value, reason } → salvesta (0 ≤ value < 1), logi ajalukku
 *
 * Väärtused EI ole saladused (äriparameetrid, logitavad — HARD #11 ei kehti).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { getSetting, setSetting, listHistory } from "../../../lib/xl-setting.js"
import { getSupplierPricing, listSuppliers } from "../../../lib/supplier-info.js"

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
  try { return await fn(c) } finally { await c.end() }
}

function requireAdmin(req: MedusaRequest, res: MedusaResponse): string | null {
  const actor = (req as any).auth_context?.actor_id
  if (!actor) {
    res.status(401).json({ message: "Authentication required" })
    return null
  }
  return String(actor)
}

// Tarnija yaml-vaikeväärtus + nimi tulevad SSoT-ist (lib/supplier-info.ts, robustne
// path-lahendus + defaults-merge; HARD #5). Siin EI loeta yaml-i uuesti.
function supplierMeta(slug: string): { name: string; yamlDefault: number } | null {
  const s = listSuppliers().find((x) => x.slug === slug)
  if (!s) return null
  const pricing = getSupplierPricing(slug)
  return { name: s.name, yamlDefault: Number(pricing?.discount_value ?? 0) || 0 }
}

function settingKey(slug: string): string {
  return `pro_discount:${slug}`
}

// value_text → number (0..<1) või null kui vigane
function parseDiscount(v: string | null | undefined): number | null {
  if (v == null) return null
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 && n < 1 ? n : null
}

async function assertTable(c: Client): Promise<void> {
  const r = await c.query(`SELECT to_regclass('public.xl_setting') IS NOT NULL AS ok`)
  if (!r.rows[0]?.ok) {
    throw new Error("xl_setting tabel puudub — jooksuta scripts/migrations/027-xl-setting.sql")
  }
}

// ── GET — praegune väärtus + yaml-default + ajalugu ──────────────────────────
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const actor = requireAdmin(req, res)
  if (!actor) return
  const supplier = String((req.query as any)?.supplier || "vevor").trim()
  const meta = supplierMeta(supplier)
  if (!meta) {
    return res.status(400).json({ message: `Tundmatu tarnija: ${supplier}` })
  }
  try {
    const data = await withPg(async (c) => {
      await assertTable(c)
      const stored = await getSetting(c, settingKey(supplier))
      const history = await listHistory(c, settingKey(supplier), 50)
      const yamlDefault = meta.yamlDefault
      const storedNum = parseDiscount(stored)
      // efektiivne = salvestatud (kui kehtiv) muidu yaml-default (sama loogika kui computeCost)
      const effective = storedNum != null ? storedNum : yamlDefault
      return {
        supplier,
        supplier_name: meta.name,
        key: settingKey(supplier),
        stored,
        stored_num: storedNum,
        yaml_default: yamlDefault,
        effective,
        source: storedNum != null ? "xl_setting" : "yaml_default",
        history,
      }
    })
    return res.json(data)
  } catch (err: any) {
    res.status(500).json({ message: err.message })
  }
}

// ── POST — salvesta uus väärtus (logib ajalukku) ─────────────────────────────
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const actor = requireAdmin(req, res)
  if (!actor) return
  const body = (req.body ?? {}) as any
  const supplier = String(body.supplier || "vevor").trim()
  if (!supplierMeta(supplier)) {
    return res.status(400).json({ message: `Tundmatu tarnija: ${supplier}` })
  }
  const value = Number(body.value)
  if (!Number.isFinite(value) || value < 0 || value >= 1) {
    return res.status(400).json({ message: "value peab olema arv 0 ≤ v < 1 (nt 0.05 = 5%)" })
  }
  const reason = body.reason ? String(body.reason).slice(0, 500) : null
  try {
    const result = await withPg(async (c) => {
      await assertTable(c)
      // normaliseeri salvestus (nt "0.0500" → "0.05")
      const valueText = String(value)
      return await setSetting(c, settingKey(supplier), valueText, {
        changedBy: actor,
        reason,
      })
    })
    return res.json({
      ok: true,
      supplier,
      ...result,
      note: "Seade salvestatud. Hinnad muutuvad alles JÄRGMISEL reprice'il (nõuab eraldi GO + stack-lukku).",
    })
  } catch (err: any) {
    res.status(500).json({ message: err.message })
  }
}
