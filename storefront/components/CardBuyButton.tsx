"use client"

import { useState, useRef } from "react"
import Link from "@/components/SafeLink"
import { ShoppingCart, Check } from "lucide-react"
import { addToCart } from "@/lib/add-to-cart"
import type { Product } from "@/lib/medusa"
import { getTranslations, isValidLocale, defaultLocale, t } from "@/lib/i18n"

/**
 * Tootekaardi ostunupp (kategooria/otsing/sarnased/viimati-vaadatud/avaleht).
 *
 * Reeglid (Tarmo 2026-12-12):
 *  - läbi müüdud (archived VÕI in_stock===false) → nuppu POLE (null).
 *  - mitu varianti (variants.length > 1) → "Vali" → tooteleht (variandi-valik seal).
 *  - 1 variant + laos → "Lisa korvi" (add-to-cart SSoT, sama lib/add-to-cart.ts):
 *      õnnestus → kaardil kinnitus "Lisatud korvi ✓" (2s) + `cart:updated` event
 *      (NavCartButton uuendab badge'i KOHE, ILMA drawerit avamata, lehelt EI lahku);
 *      viga → näita lühike veateade kaardil, ära suuna.
 *
 * add-to-cart SSoT bumpib COUNT_KEY sünkroonselt enne return'i → `cart:updated`
 * kuulaja loeb kohe õige arvu. ET/EN + mobiil.
 */
export default function CardBuyButton({
  product,
  locale,
  className = "",
}: {
  product: Product
  locale: string
  className?: string
}) {
  const dict = getTranslations(isValidLocale(locale) ? locale : defaultLocale)
  const [state, setState] = useState<"idle" | "adding" | "added" | "error">("idle")
  const busyRef = useRef(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Läbi müüdud → nuppu pole.
  const soldOut = product.archived === true || product.in_stock === false
  if (soldOut) return null

  const variants = product.variants || []
  const rawVariantId = variants[0]?.id

  // Mitu varianti → suuna tootelehele valima. (Kataloog on 100% ühe-variandiline, nii et
  // see haru praktikas ei käivitu; jääb korrektsuse/tuleviku jaoks. Meili sünteetiline
  // variant annab length===1, nii et siit ei teki valepositiivi.)
  if (variants.length > 1) {
    return (
      <Link
        href={`/${locale}/toode/${product.handle}`}
        prefetch={false}
        className={
          "flex items-center justify-center gap-1.5 h-10 rounded-lg text-[13px] md:text-[14px] font-semibold " +
          "bg-white border border-[#1a1a2e] text-[#1a1a2e] hover:bg-[#1a1a2e] hover:text-white transition-colors " +
          className
        }
      >
        {t(dict, "j43.buy.choose")}
      </Link>
    )
  }

  // Päris Medusa variant-id algab "variant_"-ga. Meili sünteetiline (`hit.id + "_v"`)
  // EI kõlba → lahenda handle järgi. Tulemus cache'itakse, et korduv-klikk ei refetchiks.
  const resolvedIdRef = useRef<string | null>(
    rawVariantId && rawVariantId.startsWith("variant_") ? rawVariantId : null
  )

  async function resolveVariantId(): Promise<string | null> {
    if (resolvedIdRef.current) return resolvedIdRef.current
    try {
      const r = await fetch(`/api/product-variant?handle=${encodeURIComponent(product.handle)}`)
      if (!r.ok) return null
      const d = await r.json()
      const vid: string | null = d?.variant_id || null
      if (vid) resolvedIdRef.current = vid
      return vid
    } catch {
      return null
    }
  }

  async function handleAdd(e: React.MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (busyRef.current) return
    busyRef.current = true
    setState("adding")
    const vid = await resolveVariantId()
    if (!vid) {
      busyRef.current = false
      if (timerRef.current) clearTimeout(timerRef.current)
      setState("error")
      timerRef.current = setTimeout(() => setState("idle"), 2500)
      return
    }
    const res = await addToCart(vid, 1)
    busyRef.current = false
    if (timerRef.current) clearTimeout(timerRef.current)
    if (res.ok) {
      setState("added")
      // NavCartButton badge uueneb KOHE, drawerit EI ava.
      try {
        window.dispatchEvent(new Event("cart:updated"))
      } catch { /* dispatchEvent ei saa sisuliselt kukkuda; korvi tegelik tulem on juba res.ok harus */ }
      timerRef.current = setTimeout(() => setState("idle"), 2000)
    } else {
      setState("error")
      timerRef.current = setTimeout(() => setState("idle"), 2500)
    }
  }

  // @container/buy: nupp ise on container → sildi peidame KAARDI/NUPU laiuse järgi (mitte vaateakna),
  // nii et kitsas slaideri-kaart laial ekraanil käitub õigesti (HARD RULE #14 — laius, mitte breakpoint).
  // whitespace-nowrap + overflow-hidden: tekst EI murdu KUNAGI 2 reale (kui mahtu napib → peidame sildi).
  const base =
    "@container/buy flex items-center justify-center gap-1.5 h-10 rounded-lg text-[13px] md:text-[14px] font-semibold transition-colors whitespace-nowrap overflow-hidden "

  if (state === "added") {
    return (
      <button type="button" disabled className={base + "bg-[#059669] text-white " + className}>
        <Check size={16} strokeWidth={2.5} />
        <span className="@max-[91px]/buy:hidden">{t(dict, "j43.buy.addedToCart")}</span>
      </button>
    )
  }

  if (state === "error") {
    return (
      <button
        type="button"
        onClick={handleAdd}
        aria-label={t(dict, "j43.buy.errorTryAgain")}
        title={t(dict, "j43.buy.errorTryAgain")}
        className={base + "bg-[#DC2626] text-white hover:bg-[#b91c1c] " + className}
      >
        <span className="@max-[91px]/buy:hidden">{t(dict, "j43.buy.errorTryAgain")}</span>
        <span className="hidden @max-[91px]/buy:inline">!</span>
      </button>
    )
  }

  return (
    <button
      type="button"
      onClick={handleAdd}
      disabled={state === "adding"}
      aria-label={t(dict, "j43.buy.addToCartShortAria")}
      className={base + "bg-[#1a1a2e] text-white hover:bg-[#0b7d79] disabled:opacity-70 " + className}
    >
      <ShoppingCart size={16} strokeWidth={2} />
      <span className="@max-[91px]/buy:hidden">
        {state === "adding" ? t(dict, "j43.buy.addingEllipsis") : t(dict, "j43.buy.addToCartShort")}
      </span>
    </button>
  )
}
