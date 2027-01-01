"use client"

import Link from "@/components/SafeLink"
import ProductGallery from "@/components/ProductGallery"
import ProductPurchasePanel from "./ProductPurchasePanel"
import CollapsibleDescription from "@/components/CollapsibleDescription"
import CollapsibleSection from "@/components/CollapsibleSection"
import ProductCompareActions from "@/components/ProductCompareActions"
import ProductWishlistButton from "@/components/ProductWishlistButton"
import TrackProductView from "@/components/TrackProductView"
import RecentlyViewed from "@/components/RecentlyViewed"
import RelatedProducts from "./RelatedProducts"
import EditableText from "@/components/admin/EditableText"
import CategoryPicker from "@/components/admin/CategoryPicker"
import { useAdmin } from "@/components/admin/AdminProvider"
import { categoryPath, getTranslations, t, isValidLocale, defaultLocale } from "@/lib/i18n"
import { getOutletBadges } from "@/lib/outlet-labels"
import { nbspUnits } from "@/lib/nbsp-units"
import { capitalizeSpecLabel } from "@/lib/spec-label"

export type ProductContentProps = {
  locale: string
  product: {
    id: string
    handle: string
    title: string
    thumbnail: string | null
    variants: any[]
    options?: any[]
    categories?: Array<{ id: string; name: string; handle: string; parent_category_id: string | null }>
    in_stock?: boolean
    archived?: boolean
    lowStockQty?: number | null
    isOutlet?: boolean
    outletSold?: boolean
    ownStock?: { qty: number } | null
  }
  localizedTitle: string
  brand?: string       // brändi-slug (filter/URL); tundmatu → "" (link ei renderdu)
  brandName?: string   // brändi kuvanimi (nt "VEVOR"); tundmatu → "" (bränd-agnostiline)
  images: Array<{ id: string; url: string }>
  specs: Array<{ key: string; value: string }>
  sellingPoints: string[]
  mainDescriptionHtml: string | null
  richDescription: string | null
  manualLinks: Array<{ label: string; href: string }>
  productTypeTrail: Array<{ name: string; handle: string }>
  breadcrumbItems: Array<{ name: string; url: string }>
  categoryId: string | null
  categoryHandle: string | null
  categoryHandles?: string[]
  categoryName: string
  relatedSearchQuery: string
  priceFormatted: string
  priceAmount: number
  priceCurrency: string
  originalAmount: number
  outlet?: {
    condition: string
    conditionLabel: string
    requiresDetail: boolean
    defect: string
  } | null
  compareItem: {
    id: string
    handle: string
    title: string
    thumbnail: string | null
    price: string
    priceAmount?: number
    priceCurrency?: string
    specs: Record<string, string>
  }
  _categoryPathFn: string // unused, locale is used instead
}

// TODO: add Stars component back when real ratings are available (Huly XLM-???).

export default function ProductContent(props: ProductContentProps) {
  const {
    locale, product, localizedTitle, brand, brandName, images, specs, sellingPoints,
    mainDescriptionHtml, richDescription, manualLinks, breadcrumbItems,
    categoryId, categoryHandle, categoryHandles, categoryName, relatedSearchQuery,
    priceFormatted, priceAmount, priceCurrency, originalAmount, outlet,
    compareItem, _categoryPathFn,
  } = props

  // HARD #14: PDP staatiline sisu sõnastikust (uus keel = sõnastiku-kirje, 0 koodimuudatust).
  const dict = getTranslations(isValidLocale(locale) ? locale : defaultLocale)
  const isOutlet = !!outlet
  // SKU nähtav AINULT admin-režiimis (Tarmo 2027-01-01) — klient ei näe tehnilist koodi.
  const { isAdmin } = useAdmin()
  const adminSku: string | null =
    (Array.isArray(product.variants)
      ? (product.variants.find((v: any) => v?.sku)?.sku ?? product.variants[0]?.sku)
      : null) || null
  // OMA-LAO lipp (Järk 2): qty>0 → "Meie laost" badge + lühem tarneaeg. Bränd-agnostiline.
  const hasOwnStock = !!product.ownStock && product.ownStock.qty > 0

  // Tarneaeg — SISU identne (BUG 3 + Järk 2 loogika), kuvatakse nüüd ostukastis hinna juures
  // (VEVOR.de muster; nõue: üle voldi 1366×768). Outlet/oma-ladu → lühem oma-lao tarne.
  const deliveryLabel = t(dict, "pdpTrust.deliveryLabel")
  const deliveryValue = isOutlet
    ? t(dict, "pdpTrust.deliveryValueOutlet")
    : hasOwnStock
      ? t(dict, "pdpTrust.deliveryValueOwnStock")
      : t(dict, "pdpTrust.deliveryValue")

  return (
    <>
      <TrackProductView
        id={product.id}
        handle={product.handle}
        title={localizedTitle}
        thumbnail={product.thumbnail}
        priceAmount={priceAmount}
        priceCurrency={priceCurrency}
      />

      {/* Breadcrumb — SSoT from category-tree.generated.json (spec §3.5.3 + INV-31).
          Never renders VEVOR productType path. */}
      <nav className="text-[15px] text-[#64748B] mb-4 min-h-[28px] flex items-center flex-nowrap min-w-0 gap-y-1 transition-opacity duration-200" aria-label="Breadcrumb">
        {breadcrumbItems.map((seg, index) => {
          const isLast = index === breadcrumbItems.length - 1
          return (
            <span key={`bc-${index}-${seg.url}`} className={"inline-flex items-center " + (isLast ? "min-w-0 shrink" : "shrink-0")}>
              {index > 0 && <span className="mx-2.5 text-[#CBD5E1] shrink-0">&rsaquo;</span>}
              {isLast ? (
                <span aria-current="page" title={seg.name} className="text-[#1a1a2e] font-semibold truncate">{seg.name}</span>
              ) : (
                <Link href={seg.url} className="text-[#64748B] hover:text-[#0b7d79] transition-colors duration-200 whitespace-nowrap shrink-0">
                  {seg.name}
                </Link>
              )}
            </span>
          )
        })}
        <CategoryPicker
          productId={product.id}
          productHandle={product.handle}
          locale={locale}
          currentHandle={categoryHandle}
          onSaved={() => window.location.reload()}
        />
      </nav>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[11fr_9fr] lg:gap-10 lg:items-start min-[1440px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_340px] min-[1440px]:gap-x-8 min-[1440px]:items-start">
        {/* Galerii — vasak veerg (col1) */}
        <div className="min-[1440px]:col-start-1">
          <ProductGallery images={images} title={localizedTitle} locale={locale} />
        </div>

        {/* Parem pool: lg (1024–1439px) = 2 veergu (info+lühiinfo → ostukast virnas);
            ≥1440px = wrapper kaob (display:contents) → 3 veergu (galerii | info+lühiinfo | ostukast). */}
        <div className="flex flex-col min-[1440px]:contents">
          {/* INFO: pealkiri + bränd + sildid + lühiinfo (3-4 põhiomadust) — keskmine veerg (col2) */}
          <div className="min-[1440px]:col-start-2">
          {/* SEISUND-sildid (Outlet): 2 silti, tuletatud toote kategooria-handle'itest
              (SSoT). ÜLDINE "Outlet toode" + SPETSIIFILINE L2 ("Kahjustatud pakend").
              Reisivad tootega — kui outlet-toode on ka oma tüübi-kategoorias
              (Outlet=kodu, tüüp=lisakuvamine), sildid ütlevad MIKS see siin on. */}
          {(() => {
            const badges = getOutletBadges(categoryHandles, locale)
            if (!badges.generic && !badges.specific) return null
            return (
              <div className="flex flex-wrap items-center gap-2 mb-3">
                {badges.generic && (
                  <span className="inline-flex items-center px-3 py-1 bg-[#1a1a2e] text-white text-[12px] font-bold rounded-md">
                    {badges.generic}
                  </span>
                )}
                {badges.specific && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#B45309] text-white text-[12px] font-bold rounded-md">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 9v4" /><path d="M12 17h.01" /><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
                    </svg>
                    {badges.specific}
                  </span>
                )}
              </div>
            )
          })()}

          <EditableText
            productId={product.id}
            productHandle={product.handle}
            field="title"
            locale={locale}
            initialValue={localizedTitle}
            onSaved={() => window.location.reload()}
          >
            <h1 className="text-lg md:text-xl font-bold text-[#1a1a2e] leading-tight tracking-tight mb-3">
              {nbspUnits(localizedTitle)}
            </h1>
          </EditableText>

          {/* Bränd: X — nähtav link brändi toodetele (filter_tokens brand:<slug> AINUS mehhanism,
              HARD RULE #5). BRÄND-AGNOSTILINE: tundmatu bränd (slug/nimi "") → EI renderdu (mitte VEVOR). */}
          {brand && brandName && (
            <p className="text-[13.5px] text-[#64748B] mb-3 -mt-1">
              {t(dict, "j43.product.brandPrefix")}
              <Link
                href={`/${locale}/otsing?filters=brand:${encodeURIComponent(brand)}`}
                className="font-semibold text-[#0b7d79] hover:text-[#0ea5a0] transition-colors duration-200"
              >
                {brandName}
              </Link>
            </p>
          )}

          {/* SKU — AINULT admin-režiimis nähtav (Tarmo 2027-01-01). Klient ei näe. */}
          {isAdmin && adminSku && (
            <p data-testid="admin-sku" className="text-[12.5px] text-[#94A3B8] mb-3 -mt-1 font-mono">
              SKU: {adminSku}
            </p>
          )}

          {/* OUTLET seisund + puudus (Tarmo 2026-12-29 lisa #4). Seisund nähtav; puudus kohustuslik
              kui "kasutatud"/"defektiga". Seadusjärgne taganemine/pretensioon kehtib, v.a kirjeldatud puudused. */}
          {outlet && (
            <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3.5">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center rounded-full bg-amber-500 px-2.5 py-0.5 text-[12px] font-bold text-white">
                  Outlet
                </span>
                <span className="text-[14px] font-semibold text-amber-900">
                  {t(dict, "j43.product.outletConditionPrefix")}{outlet.conditionLabel}
                </span>
              </div>
              {outlet.defect && (
                <p className="mt-2 text-[13.5px] leading-snug text-amber-900">
                  <span className="font-semibold">{t(dict, "j43.product.outletDefectPrefix")}</span>
                  {outlet.defect}
                </p>
              )}
              <p className="mt-2 text-[12.5px] leading-snug text-amber-800">
                {t(dict, "j43.product.outletLegalNotice")}
              </p>
            </div>
          )}

          {/* OMA-LAO badge (Järk 2, a): feed-toode OMA laos → "Meie laost" + lühem tarneaeg.
              Outletil oma seisundi-kuva → EI näita (väldib topelt-silti). */}
          {hasOwnStock && !isOutlet && (
            <div
              data-testid="own-stock-badge"
              className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#ecfdf5] border border-[#a7f3d0] px-3 py-1 text-[13px] font-semibold text-[#047857]"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 6L9 17l-5-5"/>
              </svg>
              {t(dict, "pdpTrust.ownStockBadge")}
            </div>
          )}

          {/* LÜHIINFO — 3-4 põhiomadust, col2 (pealkirja/brändi juures). Narrow: virnas info all. */}
          {specs.length > 0 && (
            <dl className="mt-5 pt-4 border-t border-[#E2E8F0] space-y-1.5 text-[13.5px] text-[#64748B]">
              {specs.slice(0, 4).map((spec, i) => (
                <div key={spec.key + i} className="flex leading-[1.5]">
                  <dt className="flex-[0_0_45%] font-normal">{capitalizeSpecLabel(spec.key)}</dt>
                  <dd className="m-0 text-[#334155] font-medium">{nbspUnits(spec.value)}</dd>
                </div>
              ))}
              {specs.length > 4 && (
                <a
                  href="#full-specifications"
                  className="inline-block mt-2 text-[13px] text-[#64748B] underline decoration-[#CBD5E1] underline-offset-[3px] hover:text-[#0b7d79] hover:decoration-[#0ea5a0]"
                >
                  {t(dict, "j43.product.viewAllSpecs")}
                </a>
              )}
            </dl>
          )}
          </div>

          {/* OSTUKAST: lg = info all virnas; ≥1440px = parem veerg (col3), kaart + sticky kerimisel.
              Sisaldab: hind, km-märge, laoseis, tarneaeg, kogus, Lisa ostukorvi, Osta kohe, lemmik/võrdlus. */}
          <div className="mt-6 min-[1440px]:mt-0 min-[1440px]:col-start-3 min-[1440px]:self-start min-[1440px]:sticky min-[1440px]:top-4 min-[1440px]:rounded-2xl min-[1440px]:border min-[1440px]:border-soft-border min-[1440px]:bg-white min-[1440px]:p-5 min-[1440px]:shadow-sm">
          <ProductPurchasePanel
            locale={locale}
            deliveryLabel={deliveryLabel}
            deliveryValue={deliveryValue}
            title={localizedTitle}
            productId={product.id}
            handle={product.handle}
            variants={product.variants || []}
            options={product.options}
            feedInStock={product.in_stock}
            archived={product.archived}
            lowStockQty={product.lowStockQty}
            isOutlet={isOutlet}
            outletSold={product.outletSold}
          />

          {/* Favorites + Compare — below Buy Now, 2-up grid, full labels */}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <ProductWishlistButton item={compareItem} locale={locale} />
            <ProductCompareActions item={compareItem} locale={locale} />
          </div>

          {/* Trust list — Warranty, Returns, Support (tarne on nüüd ostupaneelis hinna juures) */}
          <ul className="mt-5 pt-4 border-t border-[#E2E8F0] space-y-2.5 text-[13.5px] text-[#64748B]">
            <li className="flex items-start gap-2.5 leading-[1.45]">
              <svg className="shrink-0 mt-[1px]" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#0ea5a0" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/>
              </svg>
              <span>
                {/* BUG 4 (C1 otsus): "garantii · tootjapoolne" oli vale (müüja seadusjärgne
                    pretensiooniõigus, mitte tootja garantii). → "pretensiooniõigus · seadusjärgne". */}
                <span className="font-semibold text-[#334155]">{t(dict, "pdpTrust.warrantyLabel")}</span>
                <span className="mx-1.5 text-[#CBD5E1]">·</span>
                {t(dict, "pdpTrust.warrantyValue")}
              </span>
            </li>
            <li className="flex items-start gap-2.5 leading-[1.45]">
              <svg className="shrink-0 mt-[1px]" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#0ea5a0" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 12a9 9 0 1 0 3-6.7"/><polyline points="3 4 3 10 9 10"/>
              </svg>
              <span>
                {/* BUG 5: "tagastusõigus · kasutamata, originaalpakendis" oli tarbijale VALE/ebaseaduslik
                    (taganemine ei sõltu pakendist). → "taganemisõigus · põhjust avaldamata". Originaal-
                    pakendi tingimus kehtib AINULT B2B hea-tahte tekstis, mitte tarbija taganemisel. */}
                <span className="font-semibold text-[#334155]">{t(dict, "pdpTrust.returnsLabel")}</span>
                <span className="mx-1.5 text-[#CBD5E1]">·</span>
                {t(dict, "pdpTrust.returnsValue")}
              </span>
            </li>
            <li className="flex items-start gap-2.5 leading-[1.45]">
              <svg className="shrink-0 mt-[1px]" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#0ea5a0" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>
              </svg>
              <span>
                <span className="font-semibold text-[#334155]">{t(dict, "j43.product.customerSupport")}</span>
                <span className="mx-1.5 text-[#CBD5E1]">·</span>
                {t(dict, "j43.product.supportHours")}
              </span>
            </li>
          </ul>
          </div>
        </div>
      </div>

      {/* Description + Specs */}
      <div className="mt-12">
        {(() => {
          const richHasContent = richDescription && richDescription.replace(/<[^>]+>|\s/g, "").length > 20
          const descHtml = richHasContent ? richDescription : mainDescriptionHtml
          if (!descHtml) return null
          return (
            <div className="border-b border-[#E2E8F0] pb-6 mb-0">
              <h2 className="text-[17px] font-bold text-[#1a1a2e] mb-4 flex items-center gap-2">
                {t(dict, "j43.product.productDescription")}
                <EditableText
                  productId={product.id}
                  productHandle={product.handle}
                  field="description"
                  locale={locale}
                  initialValue={descHtml}
                  multiline
                  onSaved={() => window.location.reload()}
                >
                  <span aria-hidden="true" />
                </EditableText>
              </h2>
              <div className="max-w-[800px]">
                <CollapsibleDescription
                  html={nbspUnits(descHtml)}
                  defaultExpanded={true}
                  collapsedHeight={999999}
                />
              </div>
            </div>
          )
        })()}

        {/* Omadused ja üksikasjad — feature-bulletid (metadata.selling_points, locale-aware ET-overlay).
            Formaat "Pealkiri: tekst" → bold-pealkiri + kirjeldus; ilma koolonita → tervik. */}
        {sellingPoints.length > 0 && (
          <div className="border-b border-[#E2E8F0] pb-6 mb-0 pt-6">
            <h2 className="text-[17px] font-bold text-[#1a1a2e] mb-4">
              {t(dict, "j43.product.featuresDetails")}
            </h2>
            <ul className="max-w-[800px] space-y-3">
              {sellingPoints.map((point, i) => {
                const colon = point.indexOf(":")
                const hasTitle = colon > 0 && colon <= 60
                const title = hasTitle ? point.slice(0, colon).trim() : null
                const body = hasTitle ? point.slice(colon + 1).trim() : point.trim()
                if (!body && !title) return null
                return (
                  <li key={i} className="flex items-start gap-2.5 text-[14.5px] leading-[1.55] text-[#334155]">
                    <svg className="shrink-0 mt-[3px]" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0ea5a0" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                    <span>
                      {title && <span className="font-semibold text-[#1a1a2e]">{nbspUnits(title)}: </span>}
                      {nbspUnits(body)}
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {specs.length > 0 && (
          <div id="full-specifications" className="scroll-mt-20" />
        )}
        {specs.length > 0 && (
          <CollapsibleSection title={t(dict, "j43.product.specifications")} defaultOpen={true}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {[0, 1].map((col) => {
                const half = Math.ceil(specs.length / 2)
                const colSpecs = col === 0 ? specs.slice(0, half) : specs.slice(half)
                return (
                  <div key={col} className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                    {colSpecs.map((spec, i) => (
                      <div key={spec.key + i} className={"flex " + (i % 2 === 0 ? "bg-[#F1F5F9]" : "bg-white")}>
                        <div className="w-[45%] shrink-0 px-4 py-3 border-r border-[#E2E8F0]">
                          <span className="text-xs font-medium text-[#64748B]">{capitalizeSpecLabel(spec.key)}</span>
                        </div>
                        <div className="flex-1 px-4 py-3">
                          <span className="text-xs text-[#1a1a2e]">{nbspUnits(spec.value)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              })}
            </div>
          </CollapsibleSection>
        )}

        {manualLinks.length > 0 && (
          <CollapsibleSection title={t(dict, "j43.product.manualsDownloads")} defaultOpen={true}>
            <div className="flex flex-wrap gap-3">
              {manualLinks.map((manual, index) => {
                // Silt sõnastikust (HARD RULE #14): üks juhend → "Kasutusjuhend (PDF)";
                // mitu → nummerdatud "Kasutusjuhend N (PDF)". Feed'i geneeriline "Manual N" ei kuvata.
                const manualLabel =
                  manualLinks.length === 1
                    ? t(dict, "j43.product.manualSingle")
                    : t(dict, "j43.product.manualNumbered").replace("{n}", String(index + 1))
                return (
                  <a
                    key={`${manual.href}-${index}`}
                    href={manual.href}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-4 py-3 text-sm font-medium text-[#1a1a2e] hover:border-[#0ea5a0]/40 hover:text-[#0b7d79] transition-colors duration-200"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0ea5a0" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                    <span>{manualLabel}</span>
                  </a>
                )
              })}
            </div>
          </CollapsibleSection>
        )}

        {/* Arvustused: peidetud kuni arvustusi 0 (andmeallikat pole veel). Kui arvustus-voog
            läheb live'i, taasta sektsioon koos count>0 tingimusega. Tarmo 2027-01-01 (fix #6). */}
      </div>

      <RelatedProducts
        productId={product.id}
        categoryId={categoryId}
        categoryHandle={categoryHandle}
        categoryHandles={categoryHandles || []}
        searchQuery={relatedSearchQuery}
        locale={locale}
        categoryName={categoryName}
        productTitle={localizedTitle}
        productThumbnail={product.thumbnail}
        productHandle={product.handle}
        productPrice={priceAmount > 0 ? { calculated_amount: priceAmount, currency_code: priceCurrency } : null}
      />

      <RecentlyViewed currentId={product.id} />
    </>
  )
}
