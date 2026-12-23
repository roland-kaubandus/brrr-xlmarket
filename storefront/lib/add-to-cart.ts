/**
 * Ostukorvi-lisamise SSoT (üks tõde kõigile add-to-cart nuppudele).
 *
 * KRIITILINE REEGEL (2026-12-10, korvi-kadu bug):
 *   Salvestatud localStorage-korvi tohib ära visata AINULT siis, kui backend ütleb
 *   KINDLALT "cart not found" (HTTP 404 või keha type="not_found"). Variandi-/laoseisu-viga
 *   (HTTP 400, type="invalid_data" vms) EI ole korvi-viga → TÖÖTAV korv jääb alles,
 *   kasutajale näidatakse viga. Varasem loogika tegi uue korvi IGA 400 peal → kui üks
 *   toode/variant andis 400, visati terve korv (koos olemasolevate toodetega) minema.
 *
 * Kasutajad: AddToCartButton (tooteleht), StickyBuyBar, SavedForLaterSection.
 */

const CART_KEY = "xlmarket_cart_id"
const COUNT_KEY = "xlmarket_cart_count"

/**
 * Lame tüüp (mitte diskrimineeritud liit), sest projekti tsconfig on `strict: false`
 * → `!result.ok` narrowing ei elimineeriks edu-varianti → `result.kind` annaks TS2339.
 * Valikulised väljad: `ok: true` korral on `cartId`, `ok: false` korral `kind` (+ status/message).
 */
export type AddToCartResult = {
  ok: boolean
  cartId?: string
  /** cart_create_failed = korvi ei saanud luua; stock_or_variant = toote/variandi/laoseisu viga (korv säilib); network = võrk/exception */
  kind?: "cart_create_failed" | "stock_or_variant" | "network" | "no_variant"
  status?: number
  message?: string
}

async function createCart(): Promise<string | null> {
  try {
    const res = await fetch("/api/cart", { method: "POST" })
    if (!res.ok) return null
    const data = await res.json()
    const id: string | undefined = data?.cart?.id
    if (!id) return null
    localStorage.setItem(CART_KEY, id)
    return id
  } catch {
    return null
  }
}

function postItem(cartId: string, variantId: string, quantity: number) {
  return fetch("/api/cart/items", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cart_id: cartId, variant_id: variantId, quantity }),
  })
}

/**
 * Kas vastus tähendab KINDLALT puuduvat korvi? Ainult siis tohib localStorage-korvi
 * ära visata. 404 = cart id not found. 400 + type="not_found" = sama (konservatiivne).
 * 400 + type="invalid_data" (variant/laoseis) → EI, korv jääb alles.
 */
async function isCartMissing(res: Response): Promise<boolean> {
  if (res.status === 404) return true
  if (res.status !== 400) return false
  try {
    const body = await res.clone().json()
    return body?.type === "not_found"
  } catch {
    return false
  }
}

export async function addToCart(variantId: string, quantity = 1): Promise<AddToCartResult> {
  if (!variantId) return { ok: false, kind: "no_variant" }
  try {
    let cartId = localStorage.getItem(CART_KEY)
    const fromStorage = !!cartId

    if (!cartId) {
      cartId = await createCart()
      if (!cartId) return { ok: false, kind: "cart_create_failed" }
    }

    let addRes = await postItem(cartId, variantId, quantity)

    // Taastumine AINULT kindla "cart not found" korral — mitte iga 400 peal.
    if (!addRes.ok && fromStorage && (await isCartMissing(addRes))) {
      localStorage.removeItem(CART_KEY)
      localStorage.removeItem(COUNT_KEY)
      const fresh = await createCart()
      if (fresh) {
        cartId = fresh
        addRes = await postItem(cartId, variantId, quantity)
      }
    }

    if (!addRes.ok) {
      let message: string | undefined
      try {
        message = (await addRes.clone().json())?.message
      } catch { /* vastuse keha pole JSON → message jääb määramata; viga ise tagastatakse {ok:false} all */ }
      return { ok: false, kind: "stock_or_variant", status: addRes.status, message }
    }

    // Õnnestus → bump count-cache (CartSlideOver loeb seda badge'i jaoks).
    try {
      const cur = parseInt(localStorage.getItem(COUNT_KEY) || "0", 10)
      localStorage.setItem(COUNT_KEY, String(cur + quantity))
    } catch { /* localStorage puudub/täis → badge-cache vahele jäetud (kosmeetiline, korv ise õnnestus) */ }

    return { ok: true, cartId }
  } catch {
    return { ok: false, kind: "network" }
  }
}
