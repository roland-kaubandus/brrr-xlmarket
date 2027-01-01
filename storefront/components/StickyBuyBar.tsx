"use client"

import { useState, useEffect, useRef } from "react"
import { usePathname, useRouter } from "next/navigation"
import { ShoppingCart } from "lucide-react"
import { addToCart } from "@/lib/add-to-cart"
import posthog from "posthog-js"
import { trackAddToCart } from "@/lib/track"
import { getTranslations, isValidLocale, defaultLocale, t } from "@/lib/i18n"

type Props = {
  variantId: string
  title: string
  price: string
}

export default function StickyBuyBar({ variantId, title, price }: Props) {
  const pathname = usePathname()
  const router = useRouter()
  const locale = pathname.split('/')[1] === 'en' ? 'en' : 'et'
  const dict = getTranslations(isValidLocale(locale) ? locale : defaultLocale)
  const [visible, setVisible] = useState(false)
  const [adding, setAdding] = useState(false)
  const [added, setAdded] = useState(false)
  const [buying, setBuying] = useState(false)
  const [buyError, setBuyError] = useState(false)
  const busyRef = useRef(false)

  useEffect(() => {
    const handler = () => {
      setVisible(window.scrollY > 400)
    }
    window.addEventListener("scroll", handler, { passive: true })
    return () => window.removeEventListener("scroll", handler)
  }, [])

  async function handleAdd() {
    if (adding) return
    setAdding(true)
    try {
      const result = await addToCart(variantId, 1)
      if (result.ok) {
        setAdded(true)
        setTimeout(() => setAdded(false), 2500)
        trackAddToCart({ id: variantId, name: title, quantity: 1 })
        window.dispatchEvent(new CustomEvent("cart:open"))
      }
    } catch {
      // silent
    } finally {
      setAdding(false)
    }
  }

  // "Osta kohe" = add-to-cart SSoT → 200 → OTSE kassasse; VIGA → näita viga, ÄRA suuna.
  async function handleBuyNow() {
    if (busyRef.current) return
    busyRef.current = true
    setBuying(true)
    setBuyError(false)
    try {
      const result = await addToCart(variantId, 1)
      if (!result.ok) {
        setBuyError(true)
        setTimeout(() => setBuyError(false), 2500)
        return // ÄRA suuna — korv säilib
      }
      posthog.capture("buy_now", { variant_id: variantId, quantity: 1, source: "sticky_bar" })
      trackAddToCart({ id: variantId, name: title, quantity: 1 })
      router.push(`/${locale}/tellimus`)
    } catch {
      setBuyError(true)
      setTimeout(() => setBuyError(false), 2500)
    } finally {
      setBuying(false)
      busyRef.current = false
    }
  }

  if (!visible) return null

  return (
    <div
      className="fixed bottom-0 left-0 right-0 z-30 bg-white border-t border-soft-border shadow-[0_-4px_20px_rgba(0,0,0,0.08)]"
    >
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
        <div className="hidden sm:flex flex-col min-w-0">
          <p className="text-sm font-semibold text-[#1a1a2e] truncate max-w-[400px]">
            {title}
          </p>
          <p className="text-base font-bold text-[#0b7d79]">
            {price}
          </p>
        </div>
        <div className="flex items-center gap-2 sm:gap-2.5 ml-auto">
          <a
            href={`/${locale}/ostukorv`}
            className="hidden sm:inline-flex items-center px-4 py-2.5 border border-[#0ea5a0] text-[#0b7d79] text-sm font-semibold hover:bg-[#f0fdf9] rounded-lg transition-colors duration-200 shrink-0"
          >
            {t(dict, "j43.buy.cart")}
          </a>
          <button
            onClick={handleAdd}
            disabled={adding}
            className={
              "flex items-center gap-2 px-3.5 sm:px-5 py-2.5 text-sm font-semibold rounded-lg transition-colors duration-200 disabled:opacity-60 shrink-0 " +
              (added ? "bg-green-600 text-white" : "bg-[#0ea5a0] text-white hover:bg-[#0b7d79]")
            }
          >
            <ShoppingCart size={16} strokeWidth={1.5} />
            <span className="whitespace-nowrap">{added ? t(dict, "j43.buy.added") : adding ? t(dict, "j43.buy.adding") : t(dict, "j43.buy.addToCart")}</span>
          </button>
          <button
            onClick={handleBuyNow}
            disabled={buying}
            className={
              "px-4 sm:px-5 py-2.5 text-sm font-bold rounded-lg transition-colors duration-200 disabled:opacity-60 shrink-0 whitespace-nowrap " +
              (buyError ? "bg-red-600 text-white" : "bg-[#1a1a2e] text-white hover:bg-[#12121f]")
            }
          >
            {buyError
              ? t(dict, "j43.buy.errorTryAgain")
              : buying
              ? t(dict, "j43.buy.goingToCheckout")
              : t(dict, "j43.buy.buyNow")}
          </button>
        </div>
      </div>
    </div>
  )
}
