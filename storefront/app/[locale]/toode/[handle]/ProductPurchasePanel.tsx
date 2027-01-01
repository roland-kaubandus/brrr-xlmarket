"use client"

import { useEffect, useMemo, useState } from "react"
import AddToCartButton from "./AddToCartButton"
import BuyNowButton from "./BuyNowButton"
import StickyBuyBar from "@/components/StickyBuyBar"
import StockNotifyForm from "@/components/StockNotifyForm"
import { formatPrice, type ProductOption, type ProductVariant } from "@/lib/medusa"
import { useAdmin } from "@/components/admin/AdminProvider"
import posthog from "posthog-js"
import { trackViewItem } from "@/lib/track"
import { getTranslations, isValidLocale, defaultLocale, t } from "@/lib/i18n"

type Props = {
  locale: string
  title: string
  // Moodul 10 "Teata, kui saabub" — vaja ajutiselt-otsas toote lehel vormi jaoks. Meili doc.id === product.id.
  productId: string
  handle?: string | null
  variants: ProductVariant[]
  options?: ProductOption[]
  // Feed-juhitud saadavus Meili `in_stock`-ist (sama tõde mis kategooria-kaart). false =
  // churned/OOS → EI näita ostunuppu. undefined = fallback Medusa inventory-loogikale (hasInventory).
  feedInStock?: boolean
  // LÜNK 1b: archived=true → "Väljamüüdud" (lõplikult kadunud); in_stock=false ¬archived → "Ajutiselt otsas".
  archived?: boolean
  // "Viimased tükid" — feed-kogus 1–2 (SSoT route.ts feedEntryLowStockQty). null/undefined → ära näita.
  // Kuvatakse AINULT inStock-harus (väldib "Viimased tükid" + "Otsas" vastuolu).
  lowStockQty?: number | null
  // OUTLET (bug 2, Tarmo 2026-12-30): oma ladu, 1 unikaalne ühik. feedInStock tuleb route'is OMA
  // inventuurist (getOutletStock), MITTE feedist. isOutlet → EI KUNAGI "Teata kui saabub"; müüdud →
  // "Müüdud" (mitte "Ajutiselt otsas"). outletSold = oma-inventuur tõendab otsas.
  isOutlet?: boolean
  outletSold?: boolean
  // Tarneaeg (PDP ümberkujundus 2027-01-01): tõmmatud ProductContent'ist (isOutlet/hasOwnStock/feed
  // ternaar), kuvatakse hinna juures ostukastis. Sisu muutumatu — ainult asukoht (trust-listist paneeli).
  deliveryLabel?: string
  deliveryValue?: string
}

function normalizeValue(value: unknown): string {
  return String(value ?? "").trim().toLowerCase()
}

function optionValues(option?: ProductOption): string[] {
  if (!option?.values?.length) return []
  const values = option.values
    .map((value) => typeof value === "string" ? value : value?.value)
    .filter((value): value is string => Boolean(value))
  return Array.from(new Set(values))
}

function variantOptionValue(variant: ProductVariant | undefined, option: ProductOption): string {
  if (!variant) return ""
  const match = variant.options?.find((item) => {
    const optionId = item.option?.id || item.option_id
    return optionId === option.id || normalizeValue(item.option?.title) === normalizeValue(option.title)
  })
  return match?.option_value?.value || match?.value || ""
}

function hasInventory(variant: ProductVariant): boolean {
  if (variant.allow_backorder) return true
  if (variant.manage_inventory === false) return true
  if (typeof variant.inventory_quantity === "number") return variant.inventory_quantity > 0
  return true
}

export default function ProductPurchasePanel({ locale, title, productId, handle, variants, options = [], feedInStock, archived, lowStockQty, isOutlet, deliveryLabel, deliveryValue }: Props) {
  const dict = getTranslations(isValidLocale(locale) ? locale : defaultLocale)
  const usableOptions = useMemo(
    () => options.filter((option) => optionValues(option).length > 1 || normalizeValue(option.title) !== "default"),
    [options]
  )

  const defaultSelection = useMemo(() => {
    const firstVariant = variants[0]
    const initial: Record<string, string> = {}
    for (const option of usableOptions) {
      const variantValue = variantOptionValue(firstVariant, option)
      const fallbackValue = optionValues(option)[0] || ""
      initial[option.id] = variantValue || fallbackValue
    }
    return initial
  }, [usableOptions, variants])

  const [selection, setSelection] = useState<Record<string, string>>(defaultSelection)
  // Kogus on JAGATUD "Lisa ostukorvi" ja "Osta kohe" vahel (sama kogus/variant).
  const [qty, setQty] = useState(1)

  const selectedVariant = useMemo(() => {
    if (usableOptions.length === 0) return variants[0]
    return variants.find((variant) =>
      usableOptions.every((option) =>
        normalizeValue(variantOptionValue(variant, option)) === normalizeValue(selection[option.id])
      )
    ) || variants[0]
  }, [selection, usableOptions, variants])

  const price = selectedVariant?.calculated_price
  // Saadavus = feed-tõde (Meili `in_stock`, sama mis kaart) JA Medusa inventory (hasInventory).
  // feedInStock===false (churned/OOS) → alati "pole saadaval" + ostunupp peidus, sõltumata
  // Medusa dummy inventory'st. undefined → langeb hasInventory peale (tagurpidi-ühilduv).
  const inStock = selectedVariant ? (feedInStock !== false && hasInventory(selectedVariant)) : false
  const { isAdmin } = useAdmin()
  const adminQty = isAdmin && selectedVariant && typeof selectedVariant.inventory_quantity === "number"
    ? selectedVariant.inventory_quantity
    : null

  // view_item → GA4 + Meta Pixel (consent-gated, no-op ilma ID-ta). Hinnad sentides → /100.
  const variantId = selectedVariant?.id
  useEffect(() => {
    if (!variantId || !price) return
    trackViewItem(
      { id: variantId, name: title, price: price.calculated_amount / 100, quantity: 1 },
      price.currency_code || "EUR"
    )
  }, [variantId, price?.calculated_amount, price?.currency_code, title])

  const trackProduct = selectedVariant && price
    ? { id: selectedVariant.id, name: title, price: price.calculated_amount / 100, currency: price.currency_code || "EUR" }
    : undefined

  return (
    <>
      {price && (
        <>
          <div className="flex flex-wrap items-baseline gap-3 mb-1">
            <p className="text-[32px] font-bold text-[#1a1a2e] tracking-tight leading-tight">
              {formatPrice(price.calculated_amount, price.currency_code, locale)}
            </p>
            {price.original_amount > price.calculated_amount && (
              <>
                <span className="text-base text-[#64748B] line-through">
                  {formatPrice(price.original_amount, price.currency_code, locale)}
                </span>
                <span className="bg-[#DC2626] text-white text-xs font-bold px-2 py-0.5 rounded">
                  -{Math.round((1 - price.calculated_amount / price.original_amount) * 100)}%
                </span>
              </>
            )}
          </div>
          <p className="text-xs text-[#64748B] mb-5">{t(dict, "j43.buy.priceInclVat")}</p>
        </>
      )}

      <div className="mb-5 flex items-center gap-3 flex-wrap">
        {selectedVariant && inStock ? (
          <>
            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-[#059669]">
              <span className="w-2 h-2 rounded-full bg-[#059669]" />
              {t(dict, "j43.buy.inStock")}
            </span>
            {typeof lowStockQty === "number" && lowStockQty > 0 && (
              <span
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#D97706] bg-[#FEF3C7] border border-[#FCD34D] rounded px-2 py-0.5"
                title={locale === "et" ? `Laos veel ${lowStockQty} tk` : `Only ${lowStockQty} left`}
              >
                {t(dict, "j43.buy.lastItems")}
              </span>
            )}
          </>
        ) : archived ? (
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-[#64748B]">
            <span className="w-2 h-2 rounded-full bg-[#94A3B8]" />
            {t(dict, "j43.buy.soldOut")}
          </span>
        ) : isOutlet ? (
          // BUG 2: Outlet = 1 unikaalne ühik. Otsas → "Müüdud" (lõplik), MITTE "Ajutiselt otsas".
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-[#64748B]">
            <span className="w-2 h-2 rounded-full bg-[#94A3B8]" />
            {t(dict, "j43.buy.sold")}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-[#D97706]">
            <span className="w-2 h-2 rounded-full bg-[#D97706]" />
            {t(dict, "j43.buy.tempOutOfStock")}
          </span>
        )}
        {adminQty !== null && (
          <span
            className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#1a1a2e] bg-[#FCD34D] border border-[#0b7d79] rounded px-2 py-0.5"
            title="Admin only — laoseis Medusa API-st"
          >
            ADMIN: {adminQty} tk
          </span>
        )}
      </div>

      {/* Tarneaeg — hinna/laoseisu juures (PDP ümberkujundus 2027-01-01, nõue #4: above-fold).
          Sisu tuleb ProductContent'ist (isOutlet/oma-ladu/feed ternaar), muutumatu — ainult asukoht. */}
      {deliveryValue && (
        <div className="mb-5 -mt-1 flex items-start gap-2 text-sm text-[#475569]">
          <svg className="shrink-0 mt-[1px]" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#0ea5a0" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>
          </svg>
          <span>
            {deliveryLabel && <span className="font-semibold text-[#334155]">{deliveryLabel}</span>}
            {deliveryLabel && <span className="mx-1.5 text-[#CBD5E1]">·</span>}
            {deliveryValue}
          </span>
        </div>
      )}

      {usableOptions.length > 0 && (
        <div className="space-y-5 mb-6">
          {usableOptions.map((option) => (
            <div key={option.id}>
              <p className="text-sm font-semibold text-[#1a1a2e] mb-2">
                {option.title}
              </p>
              <div className="flex flex-wrap gap-2">
                {optionValues(option).map((value) => {
                  const isActive = normalizeValue(selection[option.id]) === normalizeValue(value)
                  return (
                    <button
                      key={value}
                      type="button"
                      onClick={() => {
                      setSelection((current) => ({ ...current, [option.id]: value }))
                      posthog.capture("variant_selected", { option: option.title, value })
                    }}
                      className={
                        "px-3.5 py-2 rounded-lg border text-sm transition-colors duration-200 " +
                        (isActive
                          ? "border-[#0ea5a0] bg-[#f0fdf9] text-[#0b7d79] font-semibold"
                          : "border-[#E2E8F0] bg-white text-[#1a1a2e] hover:border-[#0ea5a0]/40")
                      }
                    >
                      {value}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {selectedVariant && inStock ? (
        <div className="flex flex-col gap-3">
          <AddToCartButton variantId={selectedVariant.id} qty={qty} setQty={setQty} product={trackProduct} />
          <BuyNowButton variantId={selectedVariant.id} qty={qty} locale={locale} product={trackProduct} />
        </div>
      ) : (
        <>
          <p className="text-sm text-[#64748B]">
            {isOutlet
              ? t(dict, "j43.buy.outletSoldMsg")
              : t(dict, "j43.buy.unavailableMsg")}
          </p>
          {/* Moodul 10: "Teata, kui saabub" AINULT ajutiselt-otsas (¬archived) — arhiveeritud toode
              EI tule tagasi, seega teadet pole mõtet pakkuda. BUG 2: Outlet = unikaalne müüdud ühik,
              EI tule KUNAGI tagasi → EI KUNAGI "Teata kui saabub". Backend STOCK_NOTIFY_ENABLED väravdab. */}
          {!archived && !isOutlet && productId && (
            <StockNotifyForm productId={productId} handle={handle} locale={locale} />
          )}
        </>
      )}

      {/* BUG 2: StickyBuyBar AINULT kui laos — muidu näitas ostunuppu samaaegselt "Ajutiselt otsas"/
          "Müüdud" olekuga (vastuolu, mida Tarmo nägi). */}
      {selectedVariant && price && inStock && (
        <StickyBuyBar
          variantId={selectedVariant.id}
          title={title}
          price={formatPrice(price.calculated_amount, price.currency_code, locale)}
        />
      )}
    </>
  )
}
