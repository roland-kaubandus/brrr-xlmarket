"use client"

import { useState, useRef } from "react"
import { usePathname } from "next/navigation"
import Link from "@/components/SafeLink"
import { ShoppingCart, Check } from "lucide-react"
import posthog from "posthog-js"

export default function AddToCartButton({ variantId }: { variantId: string }) {
  const pathname = usePathname()
  const locale = pathname.split('/')[1] === 'en' ? 'en' : 'et'
  const [qty, setQty] = useState(1)
  const [loading, setLoading] = useState(false)
  const [added, setAdded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const addingRef = useRef(false)

  async function createCart(): Promise<string | null> {
    const res = await fetch("/api/cart", { method: "POST" })
    if (!res.ok) return null
    const data = await res.json()
    const id: string | undefined = data?.cart?.id
    if (!id) return null
    localStorage.setItem("xlmarket_cart_id", id)
    return id
  }

  function postItem(cartId: string) {
    return fetch("/api/cart/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        cart_id: cartId,
        variant_id: variantId,
        quantity: qty,
      }),
    })
  }

  async function handleAdd() {
    if (addingRef.current) return
    addingRef.current = true
    setLoading(true)
    setError(null)
    try {
      let cartId = localStorage.getItem("xlmarket_cart_id")
      const fromStorage = !!cartId

      if (!cartId) {
        cartId = await createCart()
        if (!cartId) {
          setError(locale === "et" ? "Ostukorvi loomine ebaõnnestus" : "Failed to create cart")
          return
        }
      }

      let addRes = await postItem(cartId)

      // Taastumine aegunud/vigase localStorage korvi puhul: kui salvestatud cart_id
      // ei kehti enam (404 / 400 cart not found), loo VÄRSKE korv ja proovi ÜKS kord
      // uuesti. Muidu jääks klient igaveseks surnud korvi külge kinni ("Failed to add").
      if (!addRes.ok && fromStorage && (addRes.status === 404 || addRes.status === 400)) {
        localStorage.removeItem("xlmarket_cart_id")
        localStorage.removeItem("xlmarket_cart_count")
        const fresh = await createCart()
        if (fresh) {
          cartId = fresh
          addRes = await postItem(cartId)
        }
      }

      if (!addRes.ok) {
        setError(locale === "et" ? "Toote lisamine ebaõnnestus" : "Failed to add product to cart")
        return
      }

      setAdded(true)
      setTimeout(() => setAdded(false), 3000)
      try {
        const cur = parseInt(localStorage.getItem("xlmarket_cart_count") || "0", 10)
        localStorage.setItem("xlmarket_cart_count", String(cur + qty))
      } catch {}
      posthog.capture("add_to_cart", {
        variant_id: variantId,
        quantity: qty,
      })
      window.dispatchEvent(new CustomEvent("cart:open"))
    } catch {
      setError("Failed to add product to cart")
    } finally {
      setLoading(false)
      addingRef.current = false
    }
  }

  return (
    <div>
      <div className="flex items-center gap-3">
        {/* Quantity selector */}
        <div className="flex border border-[#E2E8F0] rounded-lg overflow-hidden">
          <button
            onClick={() => setQty(Math.max(1, qty - 1))}
            aria-label="Decrease quantity"
            className="w-10 h-12 flex items-center justify-center hover:bg-[#F8FAFC] active:bg-[#E2E8F0] text-[#1a1a2e] font-medium text-base transition-colors duration-200"
          >
            -
          </button>
          <span className="w-12 h-12 flex items-center justify-center border-x border-[#E2E8F0] text-sm text-[#1a1a2e] font-medium tabular-nums">
            {qty}
          </span>
          <button
            onClick={() => setQty(Math.min(99, qty + 1))}
            aria-label="Increase quantity"
            className="w-10 h-12 flex items-center justify-center hover:bg-[#F8FAFC] active:bg-[#E2E8F0] text-[#1a1a2e] font-medium text-base transition-colors duration-200"
          >
            +
          </button>
        </div>

        {/* Add to cart button */}
        <button
          onClick={handleAdd}
          disabled={loading}
          className={
            "flex-1 flex items-center justify-center gap-2 h-12 px-6 font-bold text-base rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors duration-200 " +
            (added
              ? "bg-green-600 text-white hover:bg-green-700"
              : "bg-[#0ea5a0] text-white hover:bg-[#0b7d79]")
          }
        >
          {loading ? (
            <>
              <span className="w-[18px] h-[18px] border-2 border-white/30 border-t-white rounded-full animate-spin" />
              {locale === "et" ? "Lisan..." : "Adding..."}
            </>
          ) : added ? (
            <>
              <Check size={18} strokeWidth={2} />
              {locale === "et" ? "Lisatud!" : "Added!"}
            </>
          ) : (
            <>
              <ShoppingCart size={18} strokeWidth={1.5} />
              {locale === "et" ? "Lisa ostukorvi" : "Add to Cart"}
            </>
          )}
        </button>
      </div>

      {added && (
        <p className="mt-3 text-sm text-green-700 bg-green-50 px-3 py-2 rounded-lg">
          {locale === "et" ? "Toode lisatud!" : "Product added!"}{" "}
          <Link
            href={`/${locale}/ostukorv`}
            className="font-medium underline underline-offset-2 hover:text-green-900"
          >
            {locale === "et" ? "Vaata ostukorvi" : "View Cart"}
          </Link>
        </p>
      )}
      {error && (
        <p
          className="mt-3 text-sm text-red-600 bg-red-50 px-3 py-2 rounded-lg"
          role="alert"
        >
          {error}
        </p>
      )}
    </div>
  )
}
