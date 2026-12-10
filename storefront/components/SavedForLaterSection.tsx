"use client"

/**
 * "Salvestatud hiljemaks (N)" sektsioon ostukorvi all (Pakett 2 osa A).
 *
 * - Loeb külalise localStorage-nimekirja (lib/saved-for-later).
 * - Iga toote juures VÄRSKE hind + laoseis: tõmmatakse /api/product/[handle] (mitte aegunud
 *   salvestatud hind). Laost otsas → "Laost otsas", arhiveeritud → "Väljamüüdud".
 * - Nupud: "Lisa korvi" (loob korvi kui puudub; aegunud-korvi taastumine nagu AddToCartButton)
 *   ja "Kustuta". "Lisa korvi" õnnestumisel → eemalda nimekirjast + värskenda ostukorv.
 * - Mobiil-sõbralik; ET/EN inline (sama muster mis ostukorvi-leht).
 *
 * Sisselogitud konto-sünk + külalise-liitmine = osa C (hiljem) — see on külalise-kiht.
 */

import { useCallback, useEffect, useRef, useState } from "react"
import Image from "next/image"
import Link from "@/components/SafeLink"
import { ShoppingCart, Trash2, Clock } from "lucide-react"
import { readSaved, removeSaved, type SavedItem } from "@/lib/saved-for-later"

type Fresh = {
  priceFormatted: string
  inStock: boolean
  archived: boolean
  variantId: string | null
  loaded: boolean
}

export default function SavedForLaterSection({
  locale,
  version,
  onCartChanged,
}: {
  locale: "et" | "en"
  version: number
  onCartChanged: () => void
}) {
  const [items, setItems] = useState<SavedItem[]>([])
  const [fresh, setFresh] = useState<Record<string, Fresh>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Käimasolevate hindade-fetch'ide handle'd — väldib sama toote topelt-päringut, kui setFresh
  // vahepeal effekti uuesti käivitab (teine toode veel laadimata).
  const inflight = useRef<Set<string>>(new Set())

  // Loe localStorage-nimekiri (mount + kui ostukorvi-leht viis uue toote hiljemaks → version++).
  useEffect(() => {
    setItems(readSaved())
  }, [version])

  // Tõmba VÄRSKE hind + laoseis iga toote kohta (paralleelselt). Aegunud salvestatud hinda EI kuva.
  useEffect(() => {
    let cancelled = false
    const missing = items.filter((i) => !fresh[i.handle]?.loaded && !inflight.current.has(i.handle))
    if (missing.length === 0) return
    missing.forEach((i) => inflight.current.add(i.handle))
    ;(async () => {
      await Promise.all(
        missing.map(async (it) => {
          try {
            const res = await fetch(`/api/product/${encodeURIComponent(it.handle)}`)
            if (!res.ok) throw new Error(String(res.status))
            const d = await res.json()
            if (cancelled) return
            setFresh((prev) => ({
              ...prev,
              [it.handle]: {
                priceFormatted: typeof d.priceFormatted === "string" ? d.priceFormatted : "",
                inStock: d.product?.in_stock === true,
                archived: d.product?.archived === true,
                variantId: d.product?.variants?.[0]?.id ?? it.variant_id ?? null,
                loaded: true,
              },
            }))
          } catch {
            if (cancelled) return
            // Toode kadus / viga → märgi laekunuks, aga laost otsas (ei saa korvi lisada).
            setFresh((prev) => ({
              ...prev,
              [it.handle]: {
                priceFormatted: "",
                inStock: false,
                archived: false,
                variantId: it.variant_id ?? null,
                loaded: true,
              },
            }))
          }
        })
      )
    })()
    return () => {
      cancelled = true
    }
  }, [items, fresh])

  const createCart = useCallback(async (): Promise<string | null> => {
    const res = await fetch("/api/cart", { method: "POST" })
    if (!res.ok) return null
    const data = await res.json()
    const id: string | undefined = data?.cart?.id
    if (!id) return null
    localStorage.setItem("xlmarket_cart_id", id)
    return id
  }, [])

  const postItem = useCallback((cartId: string, variantId: string) => {
    return fetch("/api/cart/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cart_id: cartId, variant_id: variantId, quantity: 1 }),
    })
  }, [])

  async function handleAddToCart(it: SavedItem) {
    if (busy) return
    const f = fresh[it.handle]
    const variantId = f?.variantId ?? it.variant_id
    if (!variantId) {
      setError(locale === "et" ? "Toodet ei saa korvi lisada" : "Cannot add product to cart")
      return
    }
    setBusy(it.handle)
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
      let addRes = await postItem(cartId, variantId)
      // Aegunud/vigase localStorage korvi taastumine (sama muster mis AddToCartButton).
      if (!addRes.ok && fromStorage && (addRes.status === 404 || addRes.status === 400)) {
        localStorage.removeItem("xlmarket_cart_id")
        localStorage.removeItem("xlmarket_cart_count")
        const freshCart = await createCart()
        if (freshCart) {
          cartId = freshCart
          addRes = await postItem(cartId, variantId)
        }
      }
      if (!addRes.ok) {
        setError(locale === "et" ? "Toote lisamine ebaõnnestus" : "Failed to add product to cart")
        return
      }
      // Õnnestus → eemalda hiljemaks-nimekirjast + värskenda ostukorv.
      const next = removeSaved(it.handle)
      setItems(next)
      try {
        const cur = parseInt(localStorage.getItem("xlmarket_cart_count") || "0", 10)
        localStorage.setItem("xlmarket_cart_count", String(cur + 1))
      } catch {}
      onCartChanged()
    } catch {
      setError(locale === "et" ? "Toote lisamine ebaõnnestus" : "Failed to add product to cart")
    } finally {
      setBusy(null)
    }
  }

  function handleDelete(it: SavedItem) {
    if (busy) return
    const next = removeSaved(it.handle)
    setItems(next)
  }

  if (items.length === 0) return null

  return (
    <section className="mt-10" aria-labelledby="saved-for-later-heading" data-testid="saved-for-later">
      <div className="flex items-center gap-2 mb-4">
        <Clock size={18} strokeWidth={1.5} className="text-[#0b7d79]" />
        <h2 id="saved-for-later-heading" className="text-[18px] font-semibold text-[#1a1a2e]">
          {locale === "et" ? "Salvestatud hiljemaks" : "Saved for later"}{" "}
          <span className="text-[#64748B] font-normal">({items.length})</span>
        </h2>
      </div>

      {error && (
        <div className="mb-3 px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-[#DC2626] text-[13px]" role="alert">
          {error}
        </div>
      )}

      <div className="flex flex-col gap-3">
        {items.map((it) => {
          const f = fresh[it.handle]
          const oos = f ? !f.inStock : false
          const archived = f?.archived === true
          const loading = !f?.loaded
          const acting = busy === it.handle
          return (
            <div
              key={it.handle}
              data-testid="saved-item"
              className={"bg-white border border-[#E2E8F0] rounded-lg p-4 transition-opacity " + (acting ? "opacity-50" : "")}
            >
              <div className="flex gap-3 items-center">
                <Link href={`/${locale}/toode/${it.handle}`} className="shrink-0">
                  <div className="w-[60px] h-[60px] bg-[#F7F7F7] rounded-lg border border-[#E2E8F0] overflow-hidden">
                    {it.thumbnail ? (
                      <Image
                        src={it.thumbnail}
                        alt={it.title}
                        width={60}
                        height={60}
                        className="w-full h-full object-contain p-1"
                      />
                    ) : null}
                  </div>
                </Link>

                <div className="flex-1 min-w-0">
                  <Link href={`/${locale}/toode/${it.handle}`} className="min-w-0">
                    <p className="text-[13px] font-medium text-[#1a1a2e] hover:text-[#0b7d79] line-clamp-2 leading-[1.4] transition-colors">
                      {it.title}
                    </p>
                  </Link>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-[14px] font-bold text-[#1a1a2e]">
                      {loading ? "…" : f?.priceFormatted || "—"}
                    </span>
                    {!loading && (archived || oos) && (
                      <span
                        className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#FEF2F2] text-[#DC2626] border border-red-200"
                        data-testid="saved-oos"
                      >
                        {archived
                          ? locale === "et" ? "Väljamüüdud" : "Sold out"
                          : locale === "et" ? "Laost otsas" : "Out of stock"}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                  <button
                    onClick={() => handleAddToCart(it)}
                    disabled={!!busy || loading || oos || archived}
                    data-testid="saved-add-to-cart"
                    className="inline-flex items-center justify-center gap-1.5 px-3 h-9 text-[13px] font-semibold rounded-lg bg-[#0ea5a0] text-white hover:bg-[#0b7d79] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                  >
                    <ShoppingCart size={15} strokeWidth={1.5} />
                    {locale === "et" ? "Lisa korvi" : "Add to cart"}
                  </button>
                  <button
                    onClick={() => handleDelete(it)}
                    disabled={!!busy}
                    data-testid="saved-delete"
                    aria-label={(locale === "et" ? "Kustuta: " : "Delete: ") + it.title}
                    className="inline-flex items-center justify-center gap-1.5 px-3 h-9 text-[13px] font-medium rounded-lg text-[#64748B] border border-[#E2E8F0] hover:text-[#DC2626] hover:border-red-200 hover:bg-red-50 disabled:opacity-40 transition-colors whitespace-nowrap"
                  >
                    <Trash2 size={15} strokeWidth={1.5} />
                    {locale === "et" ? "Kustuta" : "Delete"}
                  </button>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
