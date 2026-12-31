/**
 * /admin/xl-stock/import — Olemasoleva laokauba CSV-import (Järk 2a).
 *
 * POST { csv: string, dry_run?: boolean, actor?: string }
 *   CSV veerud (laoseis-import-mall.csv): sku_voi_ean, nimi, kogus, soetushind_eur_neto, seisund
 *   - resolve variant SKU/EAN järgi · kogus>0 · soetushind → unit_cost_net_cents
 *   - dry_run=true → ainult valideerib + raporteerib (EI kirjuta); default EXECUTE.
 *   - EXECUTE → üks batch_id, iga rida = 'import' liikumine (delta=kogus, unit_cost), recompute.
 *     Transaktsioonis: KUI mõni rida vigane (match puudub/mitmene/vale kogus) → KOGU import rollback
 *     (fail-closed, ei jäta poolikut). Raport näitab iga rea staatust.
 * Tagastab { ok, batch_id?, dry_run, rows_total, rows_ok, rows_error, results:[...], summary }.
 * Auth: teenuskonto. Kirjutamine logitakse storefront-proxy's.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { insertMovement } from "../../../../lib/stock-ledger.js"
import { activeWarehouseLocationId } from "../../../../lib/site-profile.js"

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

const CONDITIONS = ["uus", "avatud_pakend", "rikutud_pakend", "kasutatud", "kahjustatud"]

/** Lihtne CSV-parser: toetab jutumärk-väljasid ja ""-escape'i. Tagastab ridade massiivi (väljade massiiv). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let field = ""
  let row: string[] = []
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++ } else inQuotes = false
      } else field += ch
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === "," || ch === ";") {
      row.push(field); field = ""
    } else if (ch === "\n") {
      row.push(field); rows.push(row); row = []; field = ""
    } else if (ch === "\r") {
      // skip
    } else field += ch
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row) }
  return rows.filter((r) => r.some((c) => c.trim() !== ""))
}

function colIndex(header: string[], candidates: string[]): number {
  const norm = header.map((h) => h.trim().toLowerCase())
  for (const c of candidates) {
    const i = norm.indexOf(c)
    if (i >= 0) return i
  }
  return -1
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  const actorId = (req as any).auth_context?.actor_id
  if (!actorId) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const body = (req.body ?? {}) as Record<string, any>
  const csv = String(body.csv ?? "")
  const dryRun = body.dry_run === true || String(body.dry_run) === "true"
  const actor = body.actor != null ? String(body.actor).trim() || null : null
  if (!csv.trim()) {
    res.status(400).json({ ok: false, error: "csv tühi" })
    return
  }

  const parsed = parseCsv(csv)
  if (parsed.length < 2) {
    res.status(400).json({ ok: false, error: "CSV-s pole andmeridu (ainult päis?)" })
    return
  }
  const header = parsed[0]
  const iSku = colIndex(header, ["sku_voi_ean", "sku/ean", "sku", "ean"])
  const iQty = colIndex(header, ["kogus", "qty", "quantity"])
  const iCost = colIndex(header, ["soetushind_eur_neto", "soetushind", "cost", "hind"])
  const iCond = colIndex(header, ["seisund", "condition"])
  const iName = colIndex(header, ["nimi", "name"])
  if (iSku < 0 || iQty < 0 || iCost < 0) {
    res.status(400).json({
      ok: false,
      error: "Päis peab sisaldama veerge: sku_voi_ean, kogus, soetushind_eur_neto",
    })
    return
  }

  const locationId = activeWarehouseLocationId()
  if (!locationId) {
    res.status(503).json({ ok: false, error: "Site-profiilil puudub lao-lokatsioon" })
    return
  }

  const c = makeClient()
  await c.connect()
  try {
    const dataRows = parsed.slice(1)
    const results: any[] = []
    // Esimene läbikäik: valideeri + resolve variant (ilma kirjutamata).
    const resolved: { line: number; variantId: string; sku: string | null; qty: number; costCents: number; cond: string; name: string }[] = []
    for (let idx = 0; idx < dataRows.length; idx++) {
      const line = idx + 2 // 1-põhine + päiserida
      const r = dataRows[idx]
      const key = (r[iSku] ?? "").trim()
      const qtyRaw = (r[iQty] ?? "").trim().replace(",", ".")
      const costRaw = (r[iCost] ?? "").trim().replace(",", ".")
      const cond = iCond >= 0 ? (r[iCond] ?? "").trim().toLowerCase() : "uus"
      const name = iName >= 0 ? (r[iName] ?? "").trim() : ""
      if (!key) { results.push({ line, status: "error", error: "sku_voi_ean puudub" }); continue }
      const qty = Number(qtyRaw)
      const cost = Number(costRaw)
      if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty <= 0) {
        results.push({ line, sku_or_ean: key, status: "error", error: "kogus peab olema positiivne täisarv" }); continue
      }
      if (!Number.isFinite(cost) || cost < 0) {
        results.push({ line, sku_or_ean: key, status: "error", error: "soetushind peab olema >= 0" }); continue
      }
      if (cond && !CONDITIONS.includes(cond)) {
        results.push({ line, sku_or_ean: key, status: "error", error: `seisund peab olema üks: ${CONDITIONS.join(", ")}` }); continue
      }
      const { rows: vr } = await c.query<{ variant_id: string; sku: string | null }>(
        `SELECT pv.id AS variant_id, pv.sku
           FROM product_variant pv
           JOIN product p ON p.id = pv.product_id
          WHERE pv.sku = $1 OR pv.ean = $1 OR pv.barcode = $1 OR pv.upc = $1
                OR p.metadata->>'vevor_upc' = $1
          LIMIT 2`,
        [key]
      )
      if (vr.length === 0) {
        results.push({ line, sku_or_ean: key, status: "error", error: "toodet ei leitud (SKU/EAN)" }); continue
      }
      if (vr.length > 1) {
        results.push({ line, sku_or_ean: key, status: "error", error: "mitmene vaste (täpsusta SKU)" }); continue
      }
      const costCents = Math.round(cost * 100)
      resolved.push({ line, variantId: vr[0].variant_id, sku: vr[0].sku, qty, costCents, cond, name })
      results.push({ line, sku_or_ean: key, variant_id: vr[0].variant_id, sku: vr[0].sku, qty, cost_net_cents: costCents, seisund: cond, status: "ok" })
    }

    const rowsError = results.filter((r) => r.status === "error").length
    const rowsOk = resolved.length

    if (dryRun) {
      res.json({
        ok: rowsError === 0,
        dry_run: true,
        rows_total: dataRows.length,
        rows_ok: rowsOk,
        rows_error: rowsError,
        results,
        summary: rowsError === 0 ? `Valmis: ${rowsOk} rida imporditavad` : `${rowsError} viga — paranda enne importi`,
      })
      return
    }

    // EXECUTE: fail-closed — kui ükski rida vigane, EI impordi midagi.
    if (rowsError > 0) {
      res.status(400).json({
        ok: false,
        dry_run: false,
        rows_total: dataRows.length,
        rows_ok: rowsOk,
        rows_error: rowsError,
        results,
        summary: `${rowsError} viga — import katkestatud, midagi ei kirjutatud`,
      })
      return
    }

    const batchId = `csv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    await c.query("BEGIN")
    try {
      for (const row of resolved) {
        await insertMovement(c, {
          variantId: row.variantId,
          sku: row.sku,
          locationId,
          delta: row.qty,
          reason: "import",
          unitCostNetCents: row.costCents,
          actor,
          note: row.cond !== "uus" ? `seisund: ${row.cond}` : null,
          batchId,
        })
      }
      await c.query("COMMIT")
    } catch (e) {
      await c.query("ROLLBACK")
      throw e
    }
    res.json({
      ok: true,
      dry_run: false,
      batch_id: batchId,
      rows_total: dataRows.length,
      rows_ok: rowsOk,
      rows_error: 0,
      results,
      summary: `Imporditud ${rowsOk} rida (batch ${batchId})`,
    })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "import failed" })
  } finally {
    await c.end()
  }
}
