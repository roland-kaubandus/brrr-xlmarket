/**
 * GET /store/xl-shipping-options?cart_id=... — TARNEVIISID KORVI TOODETE ALLIKA JÄRGI (moodul 6).
 *
 * Miks oma route (mitte natiivne /store/shipping-options): natiivne tagastab KÕIK
 * shipping_option'id. Meie peame filtreerima korvis olevate toodete tarnija
 * fulfillment_model'ite järgi (dropship=VEVOR → ainult kuller; stock=oma ladu →
 * + pakiautomaat + järeletulek). Segakorv → ainult ühisosa (kuller) + teade.
 *
 * Allikas tuleb TOOTE metadata'st (deriveSupplierSlug) — korvi line_item metadata't
 * EI ole (storefront /api/cart on trimmitud, N+1 vältimiseks), seega küsime tooted
 * product_id järgi siin backendis.
 *
 * HARD RULE #6 (ohutu vaikimisi kassa jaoks = ÄRA takista ostu):
 *   - tundmatu tarnija → dropship (konservatiivseim, ainult kuller)
 *   - kui filter jätab 0 viisi alles, aga toore nimekiri polnud tühi → FAIL-OPEN (tagasta kõik)
 * HARD RULE #14: tarneviisid tulevad config/fulfillment.yaml-ist, 0 koodimuudatust uue viisi jaoks.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import { listShippingOptionsForCartWorkflow } from "@medusajs/core-flows"
import { Client } from "pg"
import { deriveSupplierSlug, getSupplierFulfillment } from "../../../lib/supplier-info.js"
import {
  filterShippingOptions,
  cartIsMixed,
  ownWarehousePlaceholderShippingCents,
  type ShippingOptionLike,
} from "../../../lib/fulfillment-config.js"
import { ownStockBySku } from "../../../lib/own-stock.js"
import { splitLines, type SplitLineInput } from "../../../lib/fulfillment-split.js"
import { activeWarehouseLocationId } from "../../../lib/site-profile.js"

type ShippingOptionOut = ShippingOptionLike & { amount?: number; [k: string]: any }

type ShipmentOut = {
  kind: "own" | "dropship"
  label_et: string
  line_count: number
  units: number
  items: { sku: string | null; quantity: number }[]
  shipping_price_cents: number | null
  placeholder: boolean
}

/**
 * 2d split-saadetis kuva: jaga korv oma-lao ja dropship saadetisteks (routeLine, 2c).
 * TÄIESTI fail-safe — ei tohi KUNAGI murda shipping_options vastust (kassa-värav).
 * Viga / oma ladu puudub / 0 oma laoseisu → null (kassa kuvab praeguse ühe-saadetise voo).
 * Oma-lao hind = KUVA-only placeholder (Tarmo 2d, Montonio asendab). Dropship = valitav option.
 */
async function computeShipments(
  lines: { variant_sku?: string | null; quantity?: number; id?: string }[],
  dropshipPriceCents: number | null
): Promise<{ shipments: ShipmentOut[]; mixed: boolean } | null> {
  const locationId = activeWarehouseLocationId()
  if (!locationId) return null // oma ladu puudub → ei jaga
  const skuLines = (lines || [])
    .map((l) => ({
      lineId: String(l.id || ""),
      sku: (l.variant_sku ? String(l.variant_sku).trim() : "") || null,
      quantity: Math.max(0, Math.floor(Number(l.quantity) || 0)),
    }))
    .filter((l) => l.sku && l.quantity > 0)
  if (!skuLines.length) return null

  const client = new Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  try {
    const input: SplitLineInput[] = []
    for (const l of skuLines) {
      const { qty } = await ownStockBySku(client, l.sku as string, locationId)
      input.push({ lineId: l.lineId, sku: l.sku, quantity: l.quantity, ownQty: qty })
    }
    const split = splitLines(input)
    if (!split.own.length) return null // kõik dropship → praegune voog, ei näita split-kuva

    const shipments: ShipmentOut[] = []
    if (split.dropship.length) {
      shipments.push({
        kind: "dropship",
        label_et: "Tarnija otsesaadetis (kuller)",
        line_count: split.dropship.length,
        units: split.dropshipUnits,
        items: split.dropship.map((i) => ({ sku: i.sku, quantity: i.quantity })),
        shipping_price_cents: Number.isFinite(dropshipPriceCents as number) ? dropshipPriceCents : null,
        placeholder: false,
      })
    }
    shipments.push({
      kind: "own",
      label_et: "Meie laost",
      line_count: split.own.length,
      units: split.ownUnits,
      items: split.own.map((i) => ({ sku: i.sku, quantity: i.quantity })),
      shipping_price_cents: ownWarehousePlaceholderShippingCents(),
      placeholder: true,
    })
    return { shipments, mixed: split.mixed }
  } finally {
    await client.end().catch(() => {})
  }
}

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const cartId = String((req.query?.cart_id ?? "") || "").trim()
  if (!cartId) {
    return res.status(400).json({ error: "cart_id on kohustuslik" })
  }

  const cartModule = req.scope.resolve(Modules.CART)
  const productModule = req.scope.resolve(Modules.PRODUCT)

  // (1) Korvi read → product_id'd.
  const lines = await cartModule.listLineItems(
    { cart_id: cartId },
    { select: ["id", "product_id", "quantity", "variant_sku"] },
  )
  const productIds = [
    ...new Set(
      lines
        .map((l) => (l as { product_id?: string | null }).product_id)
        .filter((p): p is string => typeof p === "string" && p.length > 0),
    ),
  ]

  // (2) Tooted (external_id + metadata) → tarnija → fulfillment_model. Tühi korv → dropship (ohutu).
  const modes = new Set<string>()
  if (productIds.length) {
    const products = await productModule.listProducts(
      { id: productIds },
      { select: ["id", "external_id", "metadata"] },
    )
    for (const p of products) {
      const slug = deriveSupplierSlug(
        (p as { external_id?: string | null }).external_id,
        ((p as { metadata?: Record<string, any> | null }).metadata || {}) as Record<string, any>,
      )
      // tundmatu slug → dropship (konservatiivseim ohutu vaikimisi, HARD RULE #6)
      const ff = getSupplierFulfillment(slug)
      modes.add(ff?.fulfillment_model || "dropship")
    }
  }
  // Kui korv tühi või tooted ilma allikata → vähemalt dropship, et kuller oleks saadaval.
  if (modes.size === 0) modes.add("dropship")

  // (3) Natiivne workflow → KÕIK shipping_option'id korvile (koos metadata'ga mapping'uks).
  const workflow = listShippingOptionsForCartWorkflow(req.scope)
  const { result } = await workflow.run({
    input: {
      cart_id: cartId,
      is_return: false,
      fields: [
        "id",
        "name",
        "amount",
        "price_type",
        "metadata",
        "provider_id",
        "service_zone_id",
      ],
    },
  })
  const rawOptions = (Array.isArray(result) ? result : []) as ShippingOptionOut[]

  // (4) Filtreeri korvi mudelite järgi (fail-open kassa kaitseks).
  const { options, failOpen } = filterShippingOptions(rawOptions, modes)
  const mixed = cartIsMixed(modes)

  // (5) 2d split-saadetis kuva — TÄIESTI fail-safe, ei tohi murda ülalolevat vastust.
  //     Dropship-saadetise kuva-hind = esimene saadaolev (filtered) option amount.
  let shipments: ShipmentOut[] | null = null
  let shipmentsMixed = false
  try {
    const dropshipPrice =
      options
        .map((o) => Number((o as ShippingOptionOut).amount))
        .find((a) => Number.isFinite(a)) ?? null
    const split = await computeShipments(
      lines as { variant_sku?: string | null; quantity?: number; id?: string }[],
      Number.isFinite(dropshipPrice as number) ? (dropshipPrice as number) : null,
    )
    if (split && split.shipments.length > 1) {
      shipments = split.shipments
      shipmentsMixed = split.mixed
    }
  } catch (e) {
    // fail-open: split-kuva maha, kassa jätkab ühe-saadetise vooga (HARD RULE #6)
    shipments = null
    shipmentsMixed = false
  }

  return res.json({
    shipping_options: options,
    modes: [...modes],
    mixed,
    mixed_message: mixed
      ? "Korvis on tooteid eri ladudest — osa tooteid tuleb eraldi pakis kulleriga. Iga paki tarne arvestatakse eraldi."
      : null,
    fail_open: failOpen,
    shipments,
    shipments_mixed: shipmentsMixed,
  })
}
