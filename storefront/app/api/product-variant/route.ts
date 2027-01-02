import { NextRequest } from "next/server"
import { jsonCL } from "@/lib/json-response"
import { medusaProxy, REGION_ID } from "@/lib/medusa-proxy"
import { isValidId } from "@/lib/validation"
import { getMeiliProductByHandle } from "@/lib/meilisearch"

/**
 * Kerge variant-lahendaja tootekaardi "Lisa korvi" nupule.
 *
 * MIKS: kategooria/otsing käivad Meili kaudu (brauserist) ja `mapMeiliHitToProduct`
 * annab SÜNTEETILISE variant-id `hit.id + "_v"` (map-meili-hit.ts) — see EI OLE päris
 * Medusa variant-id, add-to-cart lükkaks tagasi. See route tagastab toote PÄRIS esimese
 * variandi id + variandi-arvu, handle järgi. (Kataloog on 100% ühe-variandiline → arv=1.)
 *
 * Kerge: ainult `id,variants.id` väljad (ei pricing-moodulit, ei kategooria-ahelat).
 */
export async function GET(req: NextRequest) {
  const handle = req.nextUrl.searchParams.get("handle") || ""
  // Handle = slug (a-z0-9 + sidekriipsud) → isValidId muster sobib.
  if (!isValidId(handle)) {
    return jsonCL({ error: "handle is required and must be a valid slug" }, { status: 400 })
  }

  try {
    // Handle-resolutsioon (sama SSoT kui /api/product/[handle]): sissetulev `handle` võib olla
    // BASE või lokaliseeritud alias (handle_et/en/ru). Meili OR-match → base `hit.handle` →
    // Medusa tunneb AINULT base-handle't. Meili-maas → kasuta sissetulnut (base resolvib).
    // BUG 2027-01-02: kaart kutsus lokaliseeritud handle'iga → Medusa 404 → "Lisa korvi" inertne.
    const meiliHit = await getMeiliProductByHandle(handle).catch(() => null)
    const baseHandle = meiliHit?.handle || handle

    const res = await medusaProxy(
      `/store/products?handle=${encodeURIComponent(baseHandle)}&region_id=${REGION_ID}&fields=id,variants.id`,
      { method: "GET" }
    )
    if (!res.ok) {
      return jsonCL({ error: "lookup_failed" }, { status: res.status })
    }
    const data = await res.json()
    const product = data?.products?.[0]
    const variants: Array<{ id: string }> = product?.variants || []
    const variantId = variants[0]?.id || null
    if (!variantId) {
      return jsonCL({ error: "no_variant" }, { status: 404 })
    }
    return jsonCL({ variant_id: variantId, variant_count: variants.length })
  } catch {
    return jsonCL({ error: "upstream_unavailable" }, { status: 503 })
  }
}
