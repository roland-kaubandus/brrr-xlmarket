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
import { deriveSupplierSlug, getSupplierFulfillment } from "../../../lib/supplier-info.js"
import {
  filterShippingOptions,
  cartIsMixed,
  type ShippingOptionLike,
} from "../../../lib/fulfillment-config.js"

type ShippingOptionOut = ShippingOptionLike & { amount?: number; [k: string]: any }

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
    { select: ["id", "product_id", "quantity"] },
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

  return res.json({
    shipping_options: options,
    modes: [...modes],
    mixed,
    mixed_message: mixed
      ? "Korvis on tooteid eri ladudest — osa tooteid tuleb eraldi pakis kulleriga. Iga paki tarne arvestatakse eraldi."
      : null,
    fail_open: failOpen,
  })
}
