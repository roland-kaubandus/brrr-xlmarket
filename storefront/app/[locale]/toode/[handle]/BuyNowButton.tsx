"use client"

import { useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { addToCart } from "@/lib/add-to-cart"
import posthog from "posthog-js"
import { trackAddToCart } from "@/lib/track"

type TrackProduct = { id: string; name?: string; price?: number; currency?: string }

/**
 * "Osta kohe" = add-to-cart SSoT (sama `lib/add-to-cart.ts`, sama kogus/variant kui
 * "Lisa ostukorvi") → ÕNNESTUB (200) → suuna OTSE kassasse (/{locale}/tellimus).
 * VIGA → näita viga, ÄRA suuna (korv säilib, nagu AddToCartButton).
 *
 * Varem oli see pelk <Link href="/ostukorv"> — toodet EI lisatud → tühi korv. (2026-12-12)
 */
export default function BuyNowButton({ variantId, qty, locale, product }: { variantId: string; qty: number; locale: string; product?: TrackProduct }) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busyRef = useRef(false)

  async function handleBuyNow() {
    if (busyRef.current) return
    busyRef.current = true
    setLoading(true)
    setError(null)
    try {
      const result = await addToCart(variantId, qty)

      if (!result.ok) {
        // Korv säilib kõigi vigade korral peale "cart not found" (mille SSoT ise lahendab).
        setError(
          result.kind === "cart_create_failed"
            ? locale === "et" ? "Ostukorvi loomine ebaõnnestus" : "Failed to create cart"
            : locale === "et" ? "Toote lisamine ebaõnnestus" : "Failed to add product to cart"
        )
        return // ÄRA suuna — viga nähtavaks
      }

      posthog.capture("buy_now", { variant_id: variantId, quantity: qty })
      // GA4 + Meta Pixel: korvi lisamine (consent-gated, no-op ilma ID-ta). begin_checkout
      // käivitub kassalehel. Osta kohe = lisamine + suunamine.
      trackAddToCart({ id: product?.id ?? variantId, name: product?.name, price: product?.price, quantity: qty }, product?.currency || "EUR")
      // Õnnestus → OTSE kassasse (mitte korvi). cart_id on localStorage'is → checkout loeb selle.
      router.push(`/${locale}/tellimus`)
    } catch {
      setError(locale === "et" ? "Toote lisamine ebaõnnestus" : "Failed to add product to cart")
    } finally {
      setLoading(false)
      busyRef.current = false
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={handleBuyNow}
        disabled={loading}
        className="block w-full text-center h-12 leading-[48px] text-sm font-bold bg-[#1a1a2e] text-white hover:bg-[#12121f] rounded-lg transition-colors duration-200 disabled:opacity-60 disabled:cursor-not-allowed"
      >
        {loading
          ? locale === "et" ? "Suunan kassasse..." : "Going to checkout..."
          : locale === "et" ? "Osta kohe" : "Buy Now"}
      </button>
      {error && (
        <p className="mt-3 text-sm text-red-600 bg-red-50 px-3 py-2 rounded-lg" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
