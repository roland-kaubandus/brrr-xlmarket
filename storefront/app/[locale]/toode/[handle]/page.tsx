import { getProduct } from "@/lib/medusa"
import { getMeiliProductByHandle } from "@/lib/meilisearch"
import { getVevorFeedEntryAsync, deriveInStock } from "@/lib/vevor-feed"
import { notFound } from "next/navigation"
import JsonLdProduct from "@/components/JsonLdProduct"
import JsonLdBreadcrumb from "@/components/JsonLdBreadcrumb"
import ProductPageClient from "./ProductPageClient"
import { deepestKnownHandle, getBreadcrumbTrail } from "@/lib/category-tree"
import { categoryPath } from "@/lib/i18n"
import { truncateAtSentence, stripHtml } from "@/lib/seo-meta"

export const revalidate = 3600

type Props = {
  params: Promise<{ handle: string; locale: string }>
}

export async function generateMetadata({ params }: Props) {
  const { handle, locale } = await params
  // meiliHit = brändi-nime SSoT (brand_name, bränd-agnostiline: tundmatu → ""). getProduct dedup'itakse
  // Next fetch-cache'is (sama kutse ProductPage'is). Meili-maas → brand_name "" → ilma brändi-osata.
  const [product, meiliHit] = await Promise.all([
    getProduct(handle),
    getMeiliProductByHandle(handle).catch(() => null),
  ])
  if (!product) return { title: "Product" }
  const ogImage = product.thumbnail
  const md = (product.metadata || {}) as Record<string, unknown>
  const str = (k: string) => (typeof md[k] === "string" && (md[k] as string).trim() ? (md[k] as string) : null)
  const titleEt = str("title_et")
  const descEt = str("description_et")
  // S1: puhas EN-master (title_en_clean/description_en_clean) on display-kvaliteet; product.title/
  // .description = TOORES VEVOR (allikas, EI kliendile). Fallback-ahel: ET → ET-väli → puhas EN-master
  // → toores; EN → puhas EN-master → toores. Nii ei näita meta kunagi toorest VEVOR-it, kui master olemas.
  const titleEnClean = str("title_en_clean")
  const descEnClean = str("description_en_clean")
  const title =
    locale === "et" && titleEt ? titleEt : titleEnClean || product.title
  // P5: meta-description = kärbitud kirjeldus lause-piiril ≤155 (truncateAtSentence);
  // enne `.substring(0,160)` lõikas keset sõna + 160>155 (Google kärbib). Toodetel pole taglinet.
  const descSource =
    locale === "et" && descEt ? descEt : descEnClean || product.description
  const desc = descSource
    ? truncateAtSentence(stripHtml(descSource))
    : truncateAtSentence(title)

  // META TITLE: "{pealkiri} — {bränd} | XLmarket".
  //   · Bränd puudub (brand_name "") → ilma brändi-osata: "{pealkiri} | XLmarket".
  //   · Liiga pikk → lühenda PEALKIRJA (mitte brändi ega saidi-nime).
  //   · SAIDINIME " | XLmarket" lisab juur-layout'i title.template (%s | XLmarket) — EI korda siin,
  //     muidu topelt-saba ("… — VEVOR | XLmarket | XLmarket"). budget arvestab template-saba
  //     pikkust, et renderdatud <title> jääks ~60 tähemärgi sisse. Saidinimi = "XLmarket" (logo/arve,
  //     ühtlustatud 2026-11-20 — varem segu "XL Market"/"XLMARKET").
  const brandName = (meiliHit as { brand_name?: string } | null)?.brand_name?.trim() || ""
  const brandPart = brandName ? ` — ${brandName}` : ""
  const TEMPLATE_TAIL = " | XLmarket"
  const MAX_TITLE = 60
  const budget = MAX_TITLE - brandPart.length - TEMPLATE_TAIL.length
  const titleTrunc =
    title.length > budget && budget > 1
      ? title.slice(0, budget - 1).trimEnd() + "…"
      : title
  const metaTitle = `${titleTrunc}${brandPart}`

  return {
    title: metaTitle,
    description: desc,
    alternates: {
      canonical: `https://xlmarket.ee/${locale}/toode/${handle}`,
      languages: {
        et: `https://xlmarket.ee/et/toode/${handle}`,
        en: `https://xlmarket.ee/en/toode/${handle}`,
      },
    },
    openGraph: {
      title: title,
      description: desc,
      images: ogImage ? [{ url: ogImage }] : [],
      type: "website",
    },
    twitter: {
      card: ogImage ? "summary_large_image" : "summary",
      title: title,
      description: desc,
      images: ogImage ? [ogImage] : [],
    },
  }
}

export default async function ProductPage({ params }: Props) {
  const { handle, locale } = await params
  let product: Awaited<ReturnType<typeof getProduct>> = null
  let meiliHit: Awaited<ReturnType<typeof getMeiliProductByHandle>> = null
  try {
    ;[product, meiliHit] = await Promise.all([
      getProduct(handle),
      getMeiliProductByHandle(handle),
    ])
  } catch (err) {
    console.error(`[ProductPage] fetch failed for handle="${handle}":`, err instanceof Error ? err.message : err)
    notFound()
  }
  if (!product) notFound()

  const variant = product.variants?.[0]
  const price = variant?.calculated_price

  // Laoseis JsonLd `availability`'le — SAMA deriveInStock SSoT, mida toote-detaili OOS-fallback
  // (route.ts) kasutab. Meili-up → meiliHit.in_stock (feed-tõde); MEILI-MAAS → feed-cache
  // predikaat (loeme feed-entry AINULT siis, kuum tee ei koorma); mõlemad maas → false
  // (konservatiivne OOS). Vale "InStock" OOS-tootel = Google-karistus → in_stock !== true = OutOfStock.
  const md = (product.metadata || {}) as Record<string, unknown>
  const feedEntry = meiliHit
    ? null
    : await getVevorFeedEntryAsync({
        vevorSku: md.vevor_sku != null ? String(md.vevor_sku) : null,
        vevorUpc: md.vevor_upc != null ? String(md.vevor_upc) : null,
      })
  const inStock = deriveInStock({ meiliHit: meiliHit as { in_stock?: boolean } | null, feedEntry })

  // BreadcrumbList JSON-LD — derive from SSoT category-tree.
  // Same candidate priority as /api/product route:
  //   1. Meili taxonomy.ancestors (resolver v2 authoritative path)
  //   2. Meili category_handles (legacy fallback)
  //   3. Medusa product.categories (Store API may return [] when category is
  //      not publicly listed — cannot be the only source)
  const taxonomyAncestors = meiliHit?.taxonomy?.ancestors || []
  const meiliHandles = meiliHit?.category_handles || []
  const medusaHandles = (product.categories || []).map((c) => c.handle).filter(Boolean) as string[]
  const canonicalNode = deepestKnownHandle([...taxonomyAncestors, ...meiliHandles, ...medusaHandles])
  const breadcrumbItems = [
    { name: "Home", url: `https://xlmarket.ee/${locale}` },
    ...(canonicalNode
      ? getBreadcrumbTrail(canonicalNode.handle, locale).map((item) => ({
          name: item.name,
          url: `https://xlmarket.ee${categoryPath(locale as "et" | "en", item.handle)}`,
        }))
      : []),
    {
      name: product.title,
      url: `https://xlmarket.ee/${locale}/toode/${product.handle}`,
    },
  ]

  return (
    <div className="max-w-[1360px] min-[1440px]:max-w-[1560px] mx-auto px-4 sm:px-6 pt-4 pb-8 sm:pt-5 sm:pb-12">
      <JsonLdProduct product={product} price={price} locale={locale} inStock={inStock} brandName={meiliHit?.brand_name || ""} />
      <JsonLdBreadcrumb items={breadcrumbItems} />
      <ProductPageClient handle={handle} locale={locale} />
    </div>
  )
}
