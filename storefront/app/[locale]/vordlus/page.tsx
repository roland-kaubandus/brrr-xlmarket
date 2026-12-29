"use client"
import { useCompare } from "@/components/CompareContext"
import { usePathname } from "next/navigation"
import { useEffect, useState } from "react"
import Link from "@/components/SafeLink"

export default function ComparePage() {
  const { items, remove, clear } = useCompare()
  const pathname = usePathname()
  const locale = pathname.split("/")[1] || "en"

  // Robustsus: tõmba VÄRSKED kanoonilised specid toote-API-st. Väldib stale localStorage-
  // snapshot'i (vana/tühi specs) — picker näitab alati jooksvaid compare_specs'e. Fallback =
  // salvestatud item.specs kui API kättesaamatu.
  const [freshSpecs, setFreshSpecs] = useState<Record<string, Record<string, string>>>({})
  // Hind: tõmba VÄRSKE + PRAEGUSE locale vorminguga toote-API-st (SSoT). Väldib stale/vales-keeles
  // localStorage-snapshot'i — picker näitab alati jooksvat hinda õiges vormingus. Fallback = salvestatud string.
  const [freshPrices, setFreshPrices] = useState<Record<string, string>>({})
  const handleKey = items.map((i) => i.handle).join(",")
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const out: Record<string, Record<string, string>> = {}
      const priceOut: Record<string, string> = {}
      await Promise.all(
        items.map(async (it) => {
          try {
            const r = await fetch(`/api/product/${encodeURIComponent(it.handle)}?locale=${locale}`)
            if (!r.ok) return
            const j = await r.json()
            const s = j?.compareItem?.specs
            if (s && typeof s === "object" && Object.keys(s).length > 0) out[it.id] = s
            const p = j?.compareItem?.price
            if (typeof p === "string" && p) priceOut[it.id] = p
          } catch { /* jäta salvestatud specs/hind alles */ }
        })
      )
      if (!cancelled) { setFreshSpecs(out); setFreshPrices(priceOut) }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handleKey, locale])
  const specsOf = (it: { id: string; specs: Record<string, string> }) => freshSpecs[it.id] || it.specs || {}

  if (items.length === 0) {
    return (
      <div className="max-w-[1360px] mx-auto px-4 py-12 text-center">
        <h1 className="text-2xl font-bold text-[#1a1a2e] mb-4">
          {locale === "et" ? "Toodete võrdlus" : "Product Comparison"}
        </h1>
        <p className="text-[#64748B] mb-6">
          {locale === "et" ? "Võrdlusesse pole tooteid lisatud. Sirvi tooteid ja vajuta \"Lisa võrdlusse\", et alustada." : "No products added to compare. Browse products and click \"Add to Compare\" to start."}
        </p>
        <Link href={`/${locale}`}
          className="inline-block px-6 py-3 bg-[#0ea5a0] text-white rounded-lg font-semibold hover:bg-[#0b7d79] transition-colors">
          {locale === "et" ? "Sirvi tooteid" : "Browse Products"}
        </Link>
      </div>
    )
  }

  // Collect all unique spec keys across all items
  const allSpecKeys = Array.from(
    new Set(items.flatMap(item => Object.keys(specsOf(item))))
  )

  return (
    <div className="max-w-[1360px] mx-auto px-4 py-8">
      {/* Breadcrumb */}
      <nav className="text-xs text-[#64748B] mb-4 flex items-center">
        <Link href={`/${locale}`} className="text-[#64748B] hover:text-[#0b7d79]">
          {locale === "et" ? "Avaleht" : "Home"}
        </Link>
        <span className="mx-1.5 text-[#CBD5E1]">&gt;</span>
        <span className="text-[#1a1a2e] font-medium">
          {locale === "et" ? "Võrdle tooteid" : "Compare Products"}
        </span>
      </nav>

      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-[#1a1a2e]">
          {locale === "et" ? "Võrdle tooteid" : "Compare Products"}
          <span className="text-base font-normal text-[#64748B] ml-2">({items.length})</span>
        </h1>
        <button onClick={clear}
          className="text-sm text-[#64748B] hover:text-[#DC2626] transition-colors">
          {locale === "et" ? "Tühjenda kõik" : "Clear all"}
        </button>
      </div>

      {/* Comparison table */}
      <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
        <table className="w-full min-w-[600px]">
          {/* Product images row */}
          <thead>
            <tr className="border-b border-[#E2E8F0]">
              <th className="p-4 text-left text-sm font-medium text-[#64748B] w-[180px] bg-[#F8FAFC]">
                {locale === "et" ? "Toode" : "Product"}
              </th>
              {items.map(item => (
                <th key={item.id} className="p-4 text-center align-top">
                  <div className="relative group">
                    <button onClick={() => remove(item.id)}
                      className="absolute -top-1 -right-1 w-6 h-6 rounded-full bg-[#64748B] text-white text-xs flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity z-10"
                      aria-label="Remove">×</button>
                    <Link href={`/${locale}/toode/${item.handle}`}>
                      <div className="w-[120px] h-[120px] mx-auto bg-[#FAFAFA] rounded-lg overflow-hidden mb-2">
                        {item.thumbnail ? (
                          <img src={item.thumbnail} alt={item.title} className="w-full h-full object-contain p-2" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[#CBD5E1]">—</div>
                        )}
                      </div>
                      <p className="text-xs font-medium text-[#1a1a2e] line-clamp-2 hover:text-[#0b7d79] transition-colors">{item.title}</p>
                    </Link>
                  </div>
                </th>
              ))}
            </tr>
            {/* Price row */}
            <tr className="border-b border-[#E2E8F0]">
              <th className="p-4 text-left text-sm font-medium text-[#64748B] bg-[#F8FAFC]">
                {locale === "et" ? "Hind" : "Price"}
              </th>
              {items.map(item => (
                <td key={item.id} className="p-4 text-center">
                  <span className="font-bold text-lg text-[#1a1a2e]">{freshPrices[item.id] || item.price || "—"}</span>
                </td>
              ))}
            </tr>
          </thead>
          <tbody>
            {/* Spec rows */}
            {allSpecKeys.map((key, i) => (
              <tr key={key} className={`border-b border-[#E2E8F0] ${i % 2 === 0 ? "bg-[#F8FAFC]" : "bg-white"}`}>
                <td className="p-4 text-sm font-medium text-[#64748B]">{key}</td>
                {items.map(item => (
                  <td key={item.id} className="p-4 text-sm text-[#1a1a2e] text-center">
                    {specsOf(item)[key] || "—"}
                  </td>
                ))}
              </tr>
            ))}
            {allSpecKeys.length === 0 && (
              <tr>
                <td colSpan={items.length + 1} className="p-8 text-center text-sm text-[#64748B]">
                  {locale === "et" ? "Võrdluseks pole spetsifikatsioone saadaval." : "No specifications available for comparison."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
