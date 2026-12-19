/**
 * POST /store/carts/:id/payment-refresh — VÄRSKE makse-sessioon (taastatud korv).
 *
 * PROBLEEM (2026-12-12, Tarmo): pooleli-korvi meeldetuletuse lingist tagasi tulnud
 * korv (SAMA cart_id) on juba kord kassa-sammud läbinud → payment_collection'il on
 * eelmisest katsest makse-sessioon. Medusa store API:
 *   POST /store/payment-collections            → tagastab OLEMASOLEVA kollektsiooni (idempotentne)
 *   POST .../payment-sessions (sama provider)  → 400 "Payment session ... already exists."
 * → `/api/cart/payment` sai non-200 → klient nägi "Makset EI algatatud".
 * Store API EI paljasta sessiooni/kollektsiooni kustutamist (DELETE → 404), seega
 * VÄRSKE sessioon ei ole storefront-ist tehtav. See backend-route lahendab:
 *
 * LAHENDUS (üks koodtee nii uuele kui taastatud korvile — HARD RULE #6 robustne):
 *   1. completed_at täidetud → { completed: true } (storefront loob uue korvi samade toodetega).
 *   2. Kustuta KÕIK olemasolevad makse-sessioonid kollektsioonis (deletePaymentSessionsWorkflow).
 *   3. Loo VÄRSKE sessioon (createPaymentSessionsWorkflow → provider.initiatePayment →
 *      värske Montonio order + kehtiv paymentUrl). Ei sõltu vana URL kehtivusest.
 *
 * Provider-valiku (Montonio eelistus, väldi pp_system_default) teeb storefront ja
 * annab provider_id kehas. Kollektsioon peab juba olemas olema (storefront POSTib
 * /store/payment-collections enne) — puudumisel 409.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys, getVariantAvailability } from "@medusajs/framework/utils"
import { createPaymentSessionsWorkflow, deletePaymentSessionsWorkflow } from "@medusajs/core-flows"

type SessionData = { paymentUrl?: string; payment_url?: string }

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const cartId = req.params.id
  const body = (req.body ?? {}) as { provider_id?: unknown }
  const providerId = typeof body.provider_id === "string" ? body.provider_id : ""

  if (!cartId || !providerId) {
    return res.status(400).json({ error: "cart id (path) ja provider_id (body) on kohustuslikud" })
  }

  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data: carts } = await query.graph({
    entity: "cart",
    filters: { id: cartId },
    fields: [
      "id",
      "completed_at",
      "sales_channel_id",
      "items.variant_id",
      "items.quantity",
      "items.title",
      "items.product_title",
      "payment_collection.id",
      "payment_collection.payment_sessions.id",
    ],
  })
  const cart = carts?.[0] as
    | {
        completed_at?: string | null
        sales_channel_id?: string | null
        items?: { variant_id?: string | null; quantity?: number; title?: string | null; product_title?: string | null }[]
        payment_collection?: { id?: string; payment_sessions?: { id: string }[] }
      }
    | undefined

  if (!cart) {
    return res.status(404).json({ error: "cart_not_found" })
  }
  // Korv juba vormistatud → storefront loob uue korvi samade toodetega.
  if (cart.completed_at) {
    return res.status(200).json({ completed: true })
  }

  const collection = cart.payment_collection
  if (!collection?.id) {
    // Storefront POSTib /store/payment-collections enne → ei tohiks juhtuda.
    return res.status(409).json({ error: "no_payment_collection" })
  }

  // 🛑 LAOSEISU HARD-VÄRAV ENNE MAKSET (Tarmo 2026-12-19). MIKS: Montonio-makse järel reserveerib
  // Medusa inventuuri alles completeCart'is (webhook/tagasi-leht) → klient saab MAKSTA ja alles siis
  // ülemüügi-vea näha. See värav katkestab ENNE makse-sessiooni → ei saa raha tarnimatu kauba eest.
  // Backend-route = ei ole storefront-ist mööda-hiilitav (otse-API-kutse läbib sama värava).
  // Autoriteetne allikas = getVariantAvailability (SAMA mida completeCart kasutab: müügikanali-asukoha-
  // + reservatsiooni-teadlik). availability=null → variant pole laohaldusega (piiramatu) → luba.
  const lineItems = (cart.items || []).filter((i) => i.variant_id)
  const variantIds = [...new Set(lineItems.map((i) => i.variant_id as string))]
  if (variantIds.length && cart.sales_channel_id) {
    const requested: Record<string, number> = {}
    const label: Record<string, string> = {}
    for (const i of lineItems) {
      const vId = i.variant_id as string
      requested[vId] = (requested[vId] || 0) + Number(i.quantity || 0)
      if (!label[vId]) label[vId] = i.product_title || i.title || vId
    }
    const avail = await getVariantAvailability(query, {
      variant_ids: variantIds,
      sales_channel_id: cart.sales_channel_id,
    })
    const insufficient = variantIds
      .map((vId) => {
        const a = avail[vId]?.availability
        if (a === null || a === undefined) return null // laohaldusega pole → piiramatu
        if (requested[vId] > a) return { variant_id: vId, title: label[vId], requested: requested[vId], available: a }
        return null
      })
      .filter(Boolean)
    if (insufficient.length) {
      return res.status(409).json({ error: "insufficient_stock", items: insufficient })
    }
  }

  // (2) Kustuta KÕIK olemasolevad sessioonid (taastatud korvi vana/aegunud sessioon).
  const existingIds = (collection.payment_sessions || []).map((s) => s.id).filter(Boolean)
  if (existingIds.length) {
    await deletePaymentSessionsWorkflow(req.scope).run({ input: { ids: existingIds } })
  }

  // (3) Loo VÄRSKE sessioon valitud provideriga → provider.initiatePayment → värske paymentUrl.
  const { result } = await createPaymentSessionsWorkflow(req.scope).run({
    input: { payment_collection_id: collection.id, provider_id: providerId },
  })

  const data = ((result as { data?: SessionData })?.data || {}) as SessionData
  const redirectUrl = data.paymentUrl || data.payment_url || null

  return res.status(200).json({
    provider_id: providerId,
    redirect_url: redirectUrl,
    payment_collection_id: collection.id,
  })
}
