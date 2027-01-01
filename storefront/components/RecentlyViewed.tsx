"use client"

import { useEffect, useState } from "react"
import { usePathname } from "next/navigation"
import Link from "@/components/SafeLink"
import { safeReadJSON } from "@/lib/safe-storage"
import { formatPrice } from "@/lib/medusa"
import { getTranslations, t } from "@/lib/i18n"

type RecentItem = {
  id: string
  handle: string
  title: string
  thumbnail: string | null
  priceAmount?: number
  priceCurrency?: string
  // Legacy: vana kirje eel-vormindatud stringiga (enne locale-SSoT fixi). Fallback.
  price?: string
}

type Props = {
  currentId: string
}

const STORAGE_KEY = "xlmarket_recently_viewed"

// BUG 8 (Tarmo 2026-12-30): vanad localStorage-kirjed salvestasid ENNE locale-SSoT fixi eel-
// vormindatud stringi (nt "€33.78" EN-vormingus) ilma numbrilise priceAmount'ita → ET-lehel
// näidati "€33.78" (vale vorming). Eralda number legacy-stringist → vorminda PRAEGUSE locale järgi.
// Toetab EN ("€33.78", "1,234.56") ja ET ("33,78 €", "1 234,56 €") vorminguid.
function parseLegacyPriceToCents(raw: string): number | null {
  const cleaned = raw.replace(/[^0-9.,]/g, "")
  if (!cleaned) return null
  const decPos = Math.max(cleaned.lastIndexOf("."), cleaned.lastIndexOf(","))
  const intPart = (decPos >= 0 ? cleaned.slice(0, decPos) : cleaned).replace(/[.,]/g, "")
  const fracPart = decPos >= 0 ? cleaned.slice(decPos + 1).replace(/[.,]/g, "") : ""
  const euros = Number(`${intPart || "0"}.${fracPart || "0"}`)
  if (!isFinite(euros) || euros <= 0) return null
  return Math.round(euros * 100)
}

export default function RecentlyViewed({ currentId }: Props) {
  const pathname = usePathname()
  const locale = pathname.split("/")[1] === "en" ? "en" : "et"
  const [items, setItems] = useState<RecentItem[]>([])

  useEffect(() => {
    const all = safeReadJSON<RecentItem[]>(STORAGE_KEY, [])
    setItems(all.filter((i) => i.id !== currentId).slice(0, 10))
  }, [currentId])

  if (items.length === 0) return null

  return (
    <section className="mt-8 md:mt-12 pt-6 md:pt-8 border-t border-[#E2E8F0]">
      <h2 className="text-[15px] md:text-[20px] font-bold text-[#1a1a2e] mb-3 md:mb-5">
        {t(getTranslations(locale), "j43.ui.recentlyViewed")}
      </h2>
      <div className="overflow-x-auto scrollbar-hide -mx-4 px-4 md:-mx-6 md:px-6">
        <div className="flex gap-3" style={{ width: "max-content" }}>
          {items.map((item) => (
            <Link
              key={item.id}
              href={`/${locale}/toode/${item.handle}`}
              className="group flex flex-col border border-[#E2E8F0] rounded-xl overflow-hidden hover:border-[#0ea5a0]/40 hover:shadow-md transition-all duration-200 bg-white w-[160px] md:w-[200px] shrink-0"
            >
              <div className="aspect-square bg-[#FAFAFA] overflow-hidden flex items-center justify-center p-3">
                {item.thumbnail ? (
                  <img
                    src={item.thumbnail}
                    alt={item.title}
                    className="max-h-full object-contain group-hover:scale-105 transition-transform duration-300"
                  />
                ) : null}
              </div>
              <div className="p-3">
                <p className="text-[13px] font-medium text-[#334155] line-clamp-2 leading-snug mb-1.5 group-hover:text-[#1a1a2e] transition-colors">
                  {item.title}
                </p>
                {(() => {
                  // Hinnavormingu SSoT: vorminda PRAEGUSE locale järgi numbrilisest väärtusest.
                  // Legacy-kirjed (ainult `price` string) → eralda number → vorminda locale järgi (bug 8).
                  const legacyCents = item.price ? parseLegacyPriceToCents(item.price) : null
                  const display =
                    typeof item.priceAmount === "number" && item.priceAmount > 0
                      ? formatPrice(item.priceAmount, item.priceCurrency || "eur", locale)
                      : legacyCents !== null
                        ? formatPrice(legacyCents, item.priceCurrency || "eur", locale)
                        : item.price || ""
                  return display ? (
                    <p className="text-[16px] font-bold text-[#1a1a2e]">{display}</p>
                  ) : null
                })()}
              </div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  )
}
