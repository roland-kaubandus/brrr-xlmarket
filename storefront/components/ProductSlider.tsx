"use client"

import { useEffect, useRef, useState } from "react"
import SafeLink from "@/components/SafeLink"
import { intlLocale } from "@/lib/medusa"
import { DEALS_MIN_VISIBLE } from "@/lib/deals"
import { getTranslations, t, isValidLocale, defaultLocale } from "@/lib/i18n"
import { getProductTitle } from "@/lib/meilisearch"

/**
 * ProductSlider — avalehe PÄRIS-kataloogi tooteslaider (asendab SeasonSpecial'i).
 *
 * Tarmo 2026-12-29: 0 tekstilubadust. Tooted tulevad OTSE Meili-indeksist
 * (kõlblikkuse-värav `eligible=true` — SSoT feed-common.mjs/eligibility-core.mjs:
 * laos + pilt + ET-sisu + hind>0). Valik: (1) XL Admin pinnitud (järjekorras),
 * (2) PÄRIS-allahindlused (discount_pct>0, sorteeritud), (3) uusimad (created_at).
 *
 * ALLAHINDLUS-SILT ("-X%") kuvatakse AINULT kui `discount_pct > 0` — indeks
 * emiteerib selle AINULT siis, kui hind on tõeline soodustus meie oma 30-päeva
 * madalaima hinna suhtes (Omnibus, correction 2). EI mingit kõvakodeeritud %-i.
 *
 * "Populaarsed" strateegia on OOTEL — pood pre-launch, reaalset müügi/populaarsuse-
 * signaali indeksis veel pole (HARD #6: ei fake-signaali). Lisandub kui tekib.
 *
 * Meili maas → slaider jääb tühjaks, näitab diskreetset "otsing taastub" riba
 * (sama muster kui vana deals-riba), EI katkesta ülejäänud avalehte.
 */

const MEILI_KEY =
  process.env.NEXT_PUBLIC_MEILI_KEY || process.env.NEXT_PUBLIC_MEILISEARCH_SEARCH_KEY || ""
const MEILI_BASE = process.env.NEXT_PUBLIC_MEILI_URL || "/meili"
const MAX_ITEMS = 12

interface SliderHit {
  id: string
  handle: string
  title: string
  title_et?: string
  title_en_clean?: string
  title_en?: string
  thumbnail?: string | null
  price?: number // eurodes (Meili)
  sale_price?: number // eurodes
  omnibus_ref_price?: number // eurodes
  discount_pct?: number
}

interface ProductSliderProps {
  locale: string
  /** XL Admin pinnitud handle'd (järjekorras, kuvatakse esimesena). */
  pins?: string[]
  /** XL Admin välistatud handle'd (ei kuvata kunagi). */
  excludes?: string[]
}

async function meiliSearch(body: Record<string, unknown>): Promise<{ ok: boolean; hits: SliderHit[] }> {
  try {
    const res = await fetch(`${MEILI_BASE}/indexes/products/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${MEILI_KEY}` },
      body: JSON.stringify(body),
    })
    if (!res.ok) return { ok: false, hits: [] }
    const data = await res.json()
    return { ok: true, hits: (data.hits ?? []) as SliderHit[] }
  } catch {
    return { ok: false, hits: [] }
  }
}

// HARD #14: jagatud SSoT (getProductTitle) — võtme-põhine locale-valik (title_et, title_ru, …).
function titleFor(h: SliderHit, locale: string): string {
  return getProductTitle(h, locale)
}

/** Hind eurodes → sentides → locale-teadlik vorming (sentideta avalehe-stiilis). */
function priceLabel(eur: number | undefined, locale: string): string {
  if (!eur || eur <= 0) return ""
  return new Intl.NumberFormat(intlLocale(locale), {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
    useGrouping: "always",
  }).format(eur)
}

export default function ProductSlider({ locale, pins = [], excludes = [] }: ProductSliderProps) {
  const dict = getTranslations(isValidLocale(locale) ? locale : defaultLocale)
  const [items, setItems] = useState<SliderHit[]>([])
  const [meiliDown, setMeiliDown] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const trackRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    let cancelled = false

    async function load() {
      const excludeSet = new Set(excludes.map((h) => h.toLowerCase()))
      const pinList = pins.filter((h) => !excludeSet.has(h.toLowerCase()))

      // Pinnitud tooted (eligible + täpne handle), kui on.
      let pinnedHits: SliderHit[] = []
      let pinOk = true
      if (pinList.length) {
        const inList = pinList.map((h) => `"${h.replace(/"/g, "")}"`).join(", ")
        const r = await meiliSearch({
          q: "",
          filter: `eligible = true AND handle IN [${inList}]`,
          limit: pinList.length,
        })
        pinOk = r.ok
        // Säilita admini järjekord.
        const byHandle = new Map(r.hits.map((h) => [h.handle, h]))
        pinnedHits = pinList.map((h) => byHandle.get(h)).filter((h): h is SliderHit => !!h)
      }

      // Päris-allahindlused + uusimad.
      const [disc, fresh] = await Promise.all([
        meiliSearch({
          q: "",
          filter: "eligible = true AND discount_pct > 0",
          sort: ["discount_pct:desc"],
          limit: MAX_ITEMS,
        }),
        meiliSearch({
          q: "",
          filter: "eligible = true",
          sort: ["created_at:desc"],
          limit: MAX_ITEMS,
        }),
      ])

      const merged: SliderHit[] = []
      const seen = new Set<string>()
      const push = (h: SliderHit) => {
        const key = h.handle?.toLowerCase()
        if (!key || seen.has(key) || excludeSet.has(key)) return
        seen.add(key)
        merged.push(h)
      }
      pinnedHits.forEach(push)
      // Allahindlused esile AINULT kui neid on vähemalt lävi (Tarmo 2026-12-29,
      // lib/deals.ts SSoT) — alla selle ei too "-X%" esile, slaider = pins + värske.
      if (disc.hits.length >= DEALS_MIN_VISIBLE) disc.hits.forEach(push)
      fresh.hits.forEach(push)

      const anyOk = pinOk && (disc.ok || fresh.ok)
      if (!cancelled) {
        setItems(merged.slice(0, MAX_ITEMS))
        setMeiliDown(!anyOk && merged.length === 0)
        setLoaded(true)
      }
    }

    load()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(pins), JSON.stringify(excludes)])

  function scrollBy(dir: 1 | -1) {
    const el = trackRef.current
    if (!el) return
    el.scrollBy({ left: dir * Math.min(el.clientWidth * 0.8, 600), behavior: "smooth" })
  }

  const heading = t(dict, "j43.product.featuredProducts")

  // Meili maas + midagi pole → diskreetne taastumis-riba (ei katkesta avalehte).
  if (loaded && meiliDown) {
    return (
      <section className="ps-wrap" aria-label={heading}>
        <div className="ps-head">
          <h2 className="ps-title">{heading}</h2>
        </div>
        <div className="ps-recover" role="status" aria-live="polite">
          <span className="ps-recover-dot" aria-hidden="true" />
          <span>
            {t(dict, "j43.product.loadingRecommendations")}
          </span>
        </div>
        <style>{sliderStyles}</style>
      </section>
    )
  }

  // Enne laadimist / tühi → ära kuva midagi (ei tühja riba, ei fake-sisu).
  if (!loaded || items.length === 0) {
    if (!loaded) {
      return (
        <section className="ps-wrap" aria-label={heading}>
          <div className="ps-head">
            <h2 className="ps-title">{heading}</h2>
          </div>
          <div className="ps-track" aria-hidden="true">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="ps-card ps-skeleton" />
            ))}
          </div>
          <style>{sliderStyles}</style>
        </section>
      )
    }
    return null
  }

  return (
    <section className="ps-wrap" aria-label={heading}>
      <div className="ps-head">
        <h2 className="ps-title">{heading}</h2>
        <div className="ps-arrows">
          <button type="button" className="ps-arrow" aria-label={t(dict, "j43.product.sliderPrevious")} onClick={() => scrollBy(-1)}>
            ‹
          </button>
          <button type="button" className="ps-arrow" aria-label={t(dict, "j43.product.sliderNext")} onClick={() => scrollBy(1)}>
            ›
          </button>
        </div>
      </div>

      <div className="ps-track" ref={trackRef}>
        {items.map((h) => {
          const title = titleFor(h, locale)
          const hasDiscount = typeof h.discount_pct === "number" && h.discount_pct > 0
          const current = hasDiscount && typeof h.sale_price === "number" ? h.sale_price : h.price
          const old = hasDiscount && typeof h.omnibus_ref_price === "number" ? h.omnibus_ref_price : undefined
          return (
            <SafeLink key={h.id} href={`/${locale}/toode/${h.handle}`} className="ps-card">
              <div className="ps-media">
                {h.thumbnail ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="ps-img" src={h.thumbnail} alt={title} loading="lazy" />
                ) : (
                  <div className="ps-img ps-img-empty" aria-hidden="true" />
                )}
                {hasDiscount && <span className="ps-badge">-{h.discount_pct}%</span>}
              </div>
              <div className="ps-body">
                <h3 className="ps-name">{title}</h3>
                <div className="ps-prices">
                  <span className="ps-price">{priceLabel(current, locale)}</span>
                  {old !== undefined && <span className="ps-oldprice">{priceLabel(old, locale)}</span>}
                </div>
              </div>
            </SafeLink>
          )
        })}
      </div>

      <style>{sliderStyles}</style>
    </section>
  )
}

const sliderStyles = `
.ps-wrap { max-width: 1280px; margin: 0 auto; padding: 24px 16px 8px; }
.ps-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; }
.ps-title { font-size: 20px; font-weight: 700; color: #1a1a2e; letter-spacing: -0.01em; margin: 0; }
.ps-arrows { display: flex; gap: 8px; }
.ps-arrow {
  width: 36px; height: 36px; border-radius: 50%; border: 1px solid #d4d8de; background: #fff;
  color: #0b7d79; font-size: 20px; line-height: 1; cursor: pointer; display: grid; place-items: center;
  transition: background .15s, border-color .15s;
}
.ps-arrow:hover { background: #f0fbfa; border-color: #0b7d79; }
.ps-arrow:focus-visible { outline: 2px solid #0b7d79; outline-offset: 2px; }
.ps-track {
  display: grid; grid-auto-flow: column; grid-auto-columns: minmax(180px, 1fr);
  gap: 14px; overflow-x: auto; scroll-snap-type: x mandatory; padding-bottom: 8px;
  scrollbar-width: thin;
}
.ps-track::-webkit-scrollbar { height: 6px; }
.ps-track::-webkit-scrollbar-thumb { background: #c7ccd4; border-radius: 3px; }
.ps-card {
  scroll-snap-align: start; background: #fff; border: 1px solid #e6e8ec; border-radius: 12px;
  overflow: hidden; display: flex; flex-direction: column; text-decoration: none;
  transition: box-shadow .15s, transform .15s;
}
.ps-card:hover { box-shadow: 0 6px 20px rgba(15,27,45,.1); transform: translateY(-2px); }
.ps-media { position: relative; aspect-ratio: 4 / 3; background: #f4f5f7; }
.ps-img { width: 100%; height: 100%; object-fit: contain; display: block; }
.ps-img-empty { background: #eef0f3; }
.ps-badge {
  position: absolute; top: 8px; left: 8px; background: #dc2626; color: #fff;
  font-size: 12px; font-weight: 700; padding: 3px 7px; border-radius: 6px;
}
.ps-body { padding: 10px 12px 14px; display: flex; flex-direction: column; gap: 6px; flex: 1; }
.ps-name {
  font-size: 13px; font-weight: 600; color: #1a1a2e; line-height: 1.35; margin: 0;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  min-height: 2.7em;
}
.ps-prices { display: flex; align-items: baseline; gap: 8px; margin-top: auto; }
.ps-price { font-size: 16px; font-weight: 700; color: #b45309; font-variant-numeric: tabular-nums; }
.ps-oldprice { font-size: 13px; color: #8a8f99; text-decoration: line-through; font-variant-numeric: tabular-nums; }
.ps-recover {
  display: flex; align-items: center; gap: 10px; padding: 14px 16px; background: #fff;
  border: 1px solid #e6e8ec; border-radius: 12px; color: #475569; font-size: 14px;
}
.ps-recover-dot { width: 9px; height: 9px; border-radius: 50%; background: #0b7d79; animation: ps-pulse 1.4s ease-in-out infinite; }
@keyframes ps-pulse { 0%,100% { opacity: .35; } 50% { opacity: 1; } }
.ps-skeleton { min-height: 230px; background: linear-gradient(90deg, #f4f5f7 25%, #eceef1 37%, #f4f5f7 63%); background-size: 400% 100%; animation: ps-shimmer 1.4s ease infinite; border: 1px solid #e6e8ec; }
@keyframes ps-shimmer { 0% { background-position: 100% 0; } 100% { background-position: 0 0; } }
@media (max-width: 640px) {
  .ps-arrows { display: none; }
  .ps-track { grid-auto-columns: minmax(150px, 70%); }
  .ps-title { font-size: 18px; }
}
@media (prefers-reduced-motion: reduce) {
  .ps-recover-dot, .ps-skeleton { animation: none; }
  .ps-card { transition: none; }
}
`
