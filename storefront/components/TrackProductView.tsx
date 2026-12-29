"use client"

import { useEffect } from "react"
import { safeReadJSON, safeWriteJSON } from "@/lib/safe-storage"

type Props = {
  id: string
  handle: string
  title: string
  thumbnail: string | null
  /** Numbriline hind (tsentides) — locale-sõltumatu; vorming tekib renderil formatPrice(locale) kaudu. */
  priceAmount: number
  /** Valuuta-kood (nt "eur"). */
  priceCurrency: string
}

type StoredItem = {
  id: string
  handle: string
  title: string
  thumbnail: string | null
  priceAmount?: number
  priceCurrency?: string
  // Vana kirje võis sisaldada eel-vormindatud stringi — loeme seda legacy fallbackina.
  price?: string
}

const STORAGE_KEY = "xlmarket_recently_viewed"

export default function TrackProductView({ id, handle, title, thumbnail, priceAmount, priceCurrency }: Props) {
  useEffect(() => {
    const items = safeReadJSON<StoredItem[]>(STORAGE_KEY, [])
    // Remove if already present, prepend to front, keep max 10
    const filtered = items.filter((i) => i.id !== id)
    filtered.unshift({ id, handle, title, thumbnail, priceAmount, priceCurrency })
    safeWriteJSON(STORAGE_KEY, filtered.slice(0, 10))
  }, [id, handle, title, thumbnail, priceAmount, priceCurrency])

  return null
}
