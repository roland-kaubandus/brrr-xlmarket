/**
 * POST /store/carts/:id/line-items-locked — HINNA-LUKUGA ostukorvi lisamine.
 *
 * PROBLEEM: feed-reprice muudab price.amount iga tsükli. Medusa
 * `refreshCartItemsWorkflow` hinnastab OLEMASOLEVAD korvi-read ümber
 * (is_custom_price=false read järgivad price_set'i). → klient, kes lisas
 * toote hinnaga X, näeks checkoutis X' (bait-and-switch + Omnibus-risk).
 *
 * LAHENDUS: lisa rida tavaliselt (Medusa arvutab JOOKSVA õige hinna oma
 * price_set'ist — klient EI saa hinda süstida), seejärel KÜLMUTA rida
 * `is_custom_price=true`, hoides sama unit_price. Edaspidised refresh'id
 * ei liiguta lukustatud ridu.
 *
 * TURVE: hind tuleb AINULT Medusa server-side arvutusest, MITTE request-body'st.
 * Body annab ainult variant_id + quantity (valideeritud).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import { addToCartWorkflow } from "@medusajs/core-flows"
import { Client } from "pg"
import { ownStockBySku } from "../../../../../lib/own-stock.js"
import { activeWarehouseLocationId } from "../../../../../lib/site-profile.js"
import { isOosFromFeed, loadFeedBySku, stockBuffer } from "../../../../../lib/feed-availability.js"

/**
 * 🚪 OVERSELL-VÄRAV (Järk 2c): oma-ainult toode (feed churned/OOS, tarnijalt EI saa juurde) → oma
 * laoseis on KÕVA lagi. Kui korvis-juba + juurde-soovitud > oma laoseis → keeld 409 selge teatega.
 * Feed laos / tundmatu SKU / viga → fail-open (EI piira; dropship katab, HARD RULE #6). Tagastab
 * { blocked, available } või null kui värav ei kehti (ei ole oma-ainult).
 */
async function ownOnlyCap(
  variantId: string,
  existingQty: number,
  requestedQty: number
): Promise<{ blocked: boolean; available: number } | null> {
  const locationId = activeWarehouseLocationId()
  if (!locationId) return null
  const client = new Client({ connectionString: process.env.DATABASE_URL })
  try {
    await client.connect()
    // variant → SKU + toote metadata (vevor_sku churned-tuvastuseks)
    const { rows } = await client.query<{ sku: string | null; metadata: Record<string, unknown> | null }>(
      `SELECT v.sku AS sku, p.metadata AS metadata
         FROM product_variant v
         JOIN product p ON p.id = v.product_id
        WHERE v.id = $1 AND v.deleted_at IS NULL
        LIMIT 1`,
      [variantId]
    )
    const sku = rows[0]?.sku ? String(rows[0].sku).trim() : null
    if (!sku) return null // ilma SKU-ta ei saa laoseisu lugeda → ei piira
    const meta = rows[0]?.metadata || null
    const { qty: ownQty } = await ownStockBySku(client, sku, locationId)
    // Kas tarnija on OTSAS (puhas feed-otsus, ownQty=0)? EI → dropship katab → ei piira (fail-open).
    const feedOosPure = isOosFromFeed(sku, meta, loadFeedBySku(), stockBuffer(), 0)
    if (!feedOosPure) return null
    // Oma-ainult: oma laoseis on lagi. Korvis + juurde > laos → keeld.
    const available = Math.max(0, ownQty - Math.max(0, existingQty))
    return { blocked: existingQty + requestedQty > ownQty, available }
  } catch {
    return null // fail-open: värava-viga EI tohi blokeerida checkoutit
  } finally {
    try {
      await client.end()
    } catch {
      /* ignore */
    }
  }
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const cartId = req.params.id
  const body = (req.body ?? {}) as { variant_id?: unknown; quantity?: unknown }
  const variantId = typeof body.variant_id === "string" ? body.variant_id : ""
  const quantity = Number(body.quantity)

  if (!cartId || !variantId) {
    return res.status(400).json({ error: "cart id (path) ja variant_id (body) on kohustuslikud" })
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
    return res.status(400).json({ error: "quantity peab olema täisarv 1..99" })
  }

  const cartModule = req.scope.resolve(Modules.CART)

  // (0) 🚪 OVERSELL-VÄRAV — oma-ainult toode: oma laoseis = kõva lagi (tarnijalt ei saa juurde).
  const existingLines = await cartModule.listLineItems(
    { cart_id: cartId },
    { select: ["id", "quantity", "variant_id"] }
  )
  const existingQty = existingLines
    .filter((l) => (l as { variant_id?: string }).variant_id === variantId)
    .reduce((s, l) => s + (Number((l as { quantity?: number }).quantity) || 0), 0)
  const cap = await ownOnlyCap(variantId, existingQty, quantity)
  if (cap && cap.blocked) {
    return res.status(409).json({
      error:
        cap.available > 0
          ? `Laos on veel ainult ${cap.available} tk. Vähendage kogust.`
          : "See toode on laos otsas ega ole tarnijalt saadaval.",
      code: "own_stock_exceeded",
      available: cap.available,
    })
  }

  // (1) Lisa rida — Medusa arvutab JOOKSVA hinna oma price_set'ist.
  await addToCartWorkflow(req.scope).run({
    input: { cart_id: cartId, items: [{ variant_id: variantId, quantity }] },
  })

  // (2) KÜLMUTA kõik veel-lukustamata read add-time hinnaga (per-ühik).
  const lines = await cartModule.listLineItems(
    { cart_id: cartId },
    { select: ["id", "unit_price", "is_custom_price"] },
  )
  const toFreeze = lines
    .filter((l) => !(l as { is_custom_price?: boolean }).is_custom_price)
    .map((l) => ({
      selector: { id: l.id },
      data: { is_custom_price: true, unit_price: l.unit_price },
    }))
  if (toFreeze.length) {
    await cartModule.updateLineItems(toFreeze)
  }

  // (3) Tagasta värske korv (checkout-vaate jaoks).
  const cart = await cartModule.retrieveCart(cartId, {
    relations: ["items"],
    select: ["id"],
  })
  return res.json({ cart, locked: toFreeze.length })
}
