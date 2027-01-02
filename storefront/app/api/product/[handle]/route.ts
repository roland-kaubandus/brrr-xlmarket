import { NextRequest, NextResponse } from "next/server"
import { getProduct, getCategoryByHandle, formatPrice, getOutletStock, getOwnStock } from "@/lib/medusa"
import { getProductMedia } from "@/lib/product-media"
import { getVevorFeedEntryAsync, deriveInStock, feedEntryLowStockQty } from "@/lib/vevor-feed"
import { getMeiliProductByHandle, getProductDescription, getProductHandle, getProductTitle } from "@/lib/meilisearch"
import { sanitizeHtml } from "@/lib/sanitize"
import { categoryPath, getTranslations, t, isValidLocale, defaultLocale } from "@/lib/i18n"
import { localeProfile } from "@/lib/locale-profile"
import { shopCurrency } from "@/lib/site-profile"
import { deepestKnownHandle, getBreadcrumbTrail } from "@/lib/category-tree"
import { OUTLET_CONDITIONS } from "@/lib/return-taxonomy"

function stringifyScalar(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value === "string") return value.trim() || null
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  return null
}

function slugify(str: string): string {
  return str.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
}

/**
 * Beautify a sanitized VEVOR rich description.
 *
 * VEVOR's source HTML uses pure <div> trees with CSS classes for hierarchy.
 * After sanitization (which strips classes and styles) we are left with a
 * flat soup of <div>/<span>/<li> with no semantic structure. This function
 * adds back hierarchy by:
 *   - dropping duplicate "Why Choose VEVOR?" PC+mobile blocks
 *   - turning short text-only divs into <h3>
 *   - wrapping orphan text into <p>
 *   - collapsing empty wrapper <div>/<span> chains
 *
 * Keep this function defensive — it should never throw and should preserve
 * the original markup if a transformation does not match.
 */
function beautifyRichDescription(html: string): string {
  if (!html || html.length < 50) return html
  let out = html

  // 1. Drop duplicate "Why Choose VEVOR?" blocks (VEVOR ships PC + mobile copy)
  let firstWhy = true
  out = out.replace(
    /<div[^>]*>\s*(?:<div[^>]*>\s*)*[^<]*Why Choose VEVOR\?[\s\S]*?<\/ul>\s*(?:<\/div>\s*){1,4}/gi,
    (match) => {
      if (firstWhy) {
        firstWhy = false
        return match
      }
      return ""
    }
  )

  // 2. Strip empty divs/spans (with possible whitespace inside) — repeat
  //    until stable to handle deeply nested empties.
  for (let i = 0; i < 4; i++) {
    const before = out
    out = out
      .replace(/<div>\s*<\/div>/gi, "")
      .replace(/<span>\s*<\/span>/gi, "")
      .replace(/<ul>\s*<\/ul>/gi, "")
    if (out === before) break
  }

  // 3. Convert short text-only <div>...</div> to <h3>.
  //    Title heuristic: 5–80 chars, no other tags inside, ends without period
  //    OR matches Title Case / known section names.
  out = out.replace(/<div>\s*([^<>][^<>]{4,79})\s*<\/div>/gi, (match, text: string) => {
    const trimmed = text.trim()
    // Skip long sentence-like content (treat as paragraph instead)
    if (trimmed.length > 70 && /[.!?]$/.test(trimmed)) return match
    // Skip if it looks like body text (>10 words and ends with period)
    const words = trimmed.split(/\s+/).length
    if (words > 10 && /[.!?]$/.test(trimmed)) return match
    // Treat as heading if Title Case, ALL CAPS, or 1-7 words without ending period
    const looksLikeTitle =
      /^[A-Z]/.test(trimmed) &&
      (words <= 7 || !/[.!?]$/.test(trimmed))
    if (!looksLikeTitle) return match
    return `<h3>${trimmed}</h3>`
  })

  // 4. Wrap longer text-only divs as paragraphs.
  out = out.replace(/<div>\s*([^<>][^<>]{20,})\s*<\/div>/gi, (_m, text: string) => {
    const trimmed = text.trim()
    return `<p>${trimmed}</p>`
  })

  // 5. Flatten <li> contents — VEVOR wraps each bullet in 2-3 layers of
  //    <div>/<span>. Extract the deepest non-empty text and rewrite to <li>text.
  out = out.replace(/<li>([\s\S]*?)<\/li>/gi, (_m, inner: string) => {
    // Strip all tags inside, collapse whitespace, decode common entities at display-time.
    const text = inner
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
    if (!text) return ""
    return `<li>${text}</li>`
  })

  // 6. Final empty-wrapper sweep
  for (let i = 0; i < 4; i++) {
    const before = out
    out = out
      .replace(/<div>\s*<\/div>/gi, "")
      .replace(/<span>\s*<\/span>/gi, "")
    if (out === before) break
  }

  return out
}

/**
 * Build a structured fallback when the product has no rich_description —
 * just the main description with <br>-separated lines. Promote the first
 * paragraph as intro, the next short lines as bullets.
 */
function structureMainDescription(text: string): string {
  if (!text) return ""
  // Split on <br> variants and newlines
  const parts = text
    .replace(/<br\s*\/?>/gi, "\n")
    .split(/\n+/)
    .map((s) => s.replace(/<[^>]+>/g, "").trim())
    .filter((s) => s.length > 0)
  if (parts.length === 0) return text
  if (parts.length === 1) return `<p>${parts[0]}</p>`

  // First long-ish line = intro paragraph; the rest = bullet list of features.
  const [intro, ...rest] = parts
  const introHtml = `<p>${intro}</p>`
  // If there are short bullet-like lines, render as <ul>
  const bulletLike = rest.filter((p) => p.length < 80 && !/[.!?]$/.test(p))
  if (bulletLike.length >= 3) {
    const items = bulletLike.map((b) => `<li>${b}</li>`).join("")
    return `${introHtml}<ul>${items}</ul>`
  }
  // Otherwise render as paragraphs
  const paragraphs = rest.map((p) => `<p>${p}</p>`).join("")
  return `${introHtml}${paragraphs}`
}

function parseSpecs(description: string): Array<{ key: string; value: string }> {
  const text = description.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
  const specs: Array<{ key: string; value: string }> = []
  const parts = text.split(",")
  for (const part of parts.slice(0, 24)) {
    const colonIdx = part.indexOf(":")
    if (colonIdx > 2 && colonIdx < 40) {
      const key = part.substring(0, colonIdx).trim()
      const value = part.substring(colonIdx + 1).trim()
      if (key.split(" ").length <= 4 && value.length > 0 && value.length < 80) {
        specs.push({ key, value })
      }
    }
  }
  return specs.slice(0, 16)
}

function collectKeyValueSpecs(value: unknown): Array<{ key: string; value: string }> {
  if (!value) return []
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (!item || typeof item !== "object") return null
        const row = item as Record<string, unknown>
        const key = stringifyScalar(row.key) || stringifyScalar(row.name) || stringifyScalar(row.label)
        const cell = stringifyScalar(row.value) || stringifyScalar(row.text)
        return key && cell ? { key, value: cell } : null
      })
      .filter((item): item is { key: string; value: string } => Boolean(item))
  }
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .map(([key, cell]) => {
        const normalized = stringifyScalar(cell)
        return normalized ? { key, value: normalized } : null
      })
      .filter((item): item is { key: string; value: string } => Boolean(item))
  }
  return []
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params
  const locale = request.nextUrl.searchParams.get("locale") || "et"

  try {
    // Handle-resolutsioon: sissetulev `handle` võib olla BASE või lokaliseeritud alias (handle_et/en/ru).
    // Meili OR-match → base `hit.handle` → Medusa toode. Meili-maas → kasuta sissetulnut (base resolvib).
    const meiliHit = await getMeiliProductByHandle(handle).catch(() => null)
    const baseHandle = meiliHit?.handle || handle
    const product = await getProduct(baseHandle)
    if (!product) return NextResponse.json({ error: "Not found" }, { status: 404 })

    // Kanooniline lokaliseeritud handle (väljund-lingid/breadcrumb) — base fallback kui alias puudub/Meili maas.
    const canonicalHandle = meiliHit ? getProductHandle(meiliHit, locale) : product.handle

    const metadata = product.metadata || {}

    // Removed the per-request getCategoryByHandle call that used
    // include_ancestors_tree=true. Breadcrumb now comes from the SSoT
    // (category-tree.generated.json) and costs 0ms instead of a Medusa round-trip.
    const [feedEntry, media] = await Promise.all([
      getVevorFeedEntryAsync({
        vevorSku: stringifyScalar(metadata.vevor_sku),
        vevorUpc: stringifyScalar(metadata.vevor_upc),
      }),
      getProductMedia({
        vevorUpc: stringifyScalar(metadata.vevor_upc),
        vevorSku: stringifyScalar(metadata.vevor_sku),
      }),
    ])

    // Locale-aware title: prefer ET (if locale=et and title_et present), else EN baseline.
    // meta.title_et is written by translate-worker.mjs; Meili reindex picks it up.
    // HARD #14: võtme-põhine locale-valik (title_et, title_ru, …); EN = baseliin.
    const metaTitleLoc = locale !== "en" ? (typeof metadata[`title_${locale}`] === "string" && (metadata[`title_${locale}`] as string).trim() ? (metadata[`title_${locale}`] as string) : null) : null
    // EN-master puhastatud baseliin (sama eelistus kui getProductTitle): kui Meili-hit puudub,
    // loe title_en_clean otse metadata'st; fallback toorele (product.title), kui puhastust pole.
    // 🔒 EN_MASTER_INDEX-värav (sama semantika kui backend/scripts/index-meilisearch.mjs): kuni lipp
    // pole 'true', clean EN EI jõua PDP-sse (otse-metadata fallback) — identne Meili-indeksi käitumisega
    // (flag=false → Meili clean='' → toores). Nii EI lekiks vigane clean PDP-sse, kui indeks on blokeeritud.
    const EN_MASTER_ON = process.env.EN_MASTER_INDEX === "true"
    const metaTitleEnClean = EN_MASTER_ON && typeof metadata.title_en_clean === "string" && metadata.title_en_clean.trim() ? metadata.title_en_clean : null
    const localizedTitle = meiliHit
      ? getProductTitle(meiliHit, locale)
      : (metaTitleLoc || metaTitleEnClean || product.title)
    const metaDescLoc = locale !== "en" ? (typeof metadata[`description_${locale}`] === "string" && (metadata[`description_${locale}`] as string).trim() ? (metadata[`description_${locale}`] as string) : null) : null
    const metaDescEnClean = EN_MASTER_ON && typeof metadata.description_en_clean === "string" && metadata.description_en_clean.trim() ? metadata.description_en_clean : null
    const localizedDescription = meiliHit
      ? getProductDescription(meiliHit, locale)
      : (metaDescLoc || metaDescEnClean || product.description || "")
    const variant = product.variants?.[0]
    // Hind Meili'st (kõik tooted 1-variant, Meili price === Medusa calc_price).
    // Väldib Medusa `calculated_price` pricing-moodul query.graph-laiendust mis
    // concurrency'l ujutab event-loop'i (cart-stall juur 2026-06-07). Fallback
    // Medusa calc_price'ile kui Meili-hit puudub.
    const meiliPriceEur = typeof (meiliHit as { price?: number } | null)?.price === "number" ? (meiliHit as { price: number }).price : null
    // OMNIBUS-VÄRAV (98/6/EÜ art 6a): allahindlus (original>calculated) AINULT kui
    // tegelik soodushind + 30p-viitehind (omnibus_ref_price price_history'st) olemas.
    // Puudub → original = calculated (allahindluse UI pime). Vt lib/map-meili-hit.ts.
    const omnibusHit = meiliHit as { sale_price?: number; omnibus_ref_price?: number } | null
    const salePriceD = typeof omnibusHit?.sale_price === "number" ? omnibusHit.sale_price : null
    const omnibusRefD = typeof omnibusHit?.omnibus_ref_price === "number" ? omnibusHit.omnibus_ref_price : null
    const omnibusOkD = meiliPriceEur != null && salePriceD != null && omnibusRefD != null && salePriceD < omnibusRefD
    const calcEur = omnibusOkD ? salePriceD! : meiliPriceEur
    const origEur = omnibusOkD ? omnibusRefD! : meiliPriceEur
    const price = meiliPriceEur != null
      ? { calculated_amount: Math.round(calcEur! * 100), original_amount: Math.round(origEur! * 100), currency_code: shopCurrency() }
      : variant?.calculated_price

    // Gallery images
    const metaGalleryImages: Array<{ id: string; url: string }> = Array.isArray(metadata.gallery_images)
      ? (metadata.gallery_images as string[])
          .filter((u): u is string => typeof u === "string" && u.length > 0)
          .map((url, i) => ({ id: `meta_gallery_${i}`, url: url.replace(/\/goods_img-/, "/original_img-") }))
      : []

    // Peapilt (kaardi thumbnail) ESIMESENA — gallery_images EI sisalda thumbnail'i (100% toodetest),
    // seega ilma selleta puuduks kaardi peapilt tootelehe galeriist. Map-dedup url-i järgi hoiab
    // thumbnail-esimese järjekorra + väldib topelt kui thumbnail juba gallery-s (harv).
    const thumbImage = product.thumbnail
      ? [{ id: "thumb", url: product.thumbnail.replace(/\/goods_img-/, "/original_img-") }]
      : []

    const images = Array.from(
      new Map(
        [
          ...thumbImage,
          ...metaGalleryImages,
          ...(metaGalleryImages.length === 0
            ? (product.images || []).map((img) => ({ ...img, url: img.url.replace(/\/goods_img-/, "/original_img-") }))
            : []),
        ]
          .filter((image) => Boolean(image?.url))
          .map((image, index) => [image.url, { id: image.id || `img_${index}`, url: image.url }])
      ).values()
    )

    // Specs
    const likelySpecKeys = ["specs", "specifications", "technical_specs", "technical_data", "attributes", "details", "parameters"]
    let specs: Array<{ key: string; value: string }> = []
    for (const key of likelySpecKeys) {
      const s = collectKeyValueSpecs(metadata[key])
      if (s.length > 0) { specs = s.slice(0, 24); break }
    }
    if (specs.length === 0 && product.description) specs = parseSpecs(product.description)
    if (specs.length === 0 && feedEntry?.descriptionHtml) specs = parseSpecs(feedEntry.descriptionHtml)

    // Struktureeritud mõõdud + kaal metadata'st (USALDUSVÄÄRNE — EI tekst-parse) →
    // PREPEND spec-loendisse (usaldusväärne struktuur parseSpecs'i peale). Locale-aware
    // labelid. Tingimuslik: puuduvat rida ei näidata.
    // HARD RULE #14: spetsitabeli SILDID tulevad keele-profiilist (localeProfile), MITTE
    // kõvasti `locale === "et"` ternaarist. Väärtused tulevad endiselt keele-allikast (struktuur).
    // Uus keel = uus config/locales/<xx>.json specLabels-sektsioon, 0 koodimuudatust siin.
    const specLabels = localeProfile(locale).specLabels
    const structuredSpecs: Array<{ key: string; value: string }> = []
    const dim = metadata.dimensions as { high?: number; wide?: number; long?: number; unit?: string } | null | undefined
    if (dim && typeof dim === "object") {
      const { high, wide, long } = dim
      const unit = typeof dim.unit === "string" && dim.unit ? dim.unit : "cm"
      if (typeof high === "number" && high > 0 && typeof wide === "number" && wide > 0 && typeof long === "number" && long > 0) {
        // K×L×P = kõrgus × laius × pikkus.
        structuredSpecs.push({
          key: specLabels.dimensions,
          value: `${high} × ${wide} × ${long} ${unit}`,
        })
      }
    }
    // KAAL: neto (metadata.specs.kaal.v, kirjelduse "Net Weight"-ist) vs bruto (metadata.weight_kg, feed pakendiga).
    //   Klient näeb neto esmajärjekorras; bruto AINULT kui oluliselt erineb (raske kaup: pakendi-kaal loeb tarnel).
    //   Sildid keele-profiilist (HARD RULE #14). Neto puudu → kuvatav kaal ON pakendiga (bruto) →
    //   silt "Pakendiga kaal"/"Packaged weight" (weightGross), MITTE aus "Kaal" (Tarmo 2026-12-31:
    //   bruto-silt kahtlastel toodetel — ära esita pakendiga kaalu neto-na).
    const kaalCanon = (metadata.specs as Record<string, { v?: number } | null> | undefined)?.kaal
    const netKg = kaalCanon && typeof kaalCanon === "object" && typeof kaalCanon.v === "number" && kaalCanon.v > 0 ? kaalCanon.v : null
    const wkg = metadata.weight_kg
    const grossKg = typeof wkg === "number" && wkg > 0 ? wkg : null
    if (netKg != null) {
      structuredSpecs.push({ key: specLabels.weightNet, value: `${netKg} kg` })
      if (grossKg != null && grossKg > netKg * 1.05 && grossKg - netKg > 0.3) {
        structuredSpecs.push({ key: specLabels.weightGross, value: `${grossKg} kg` })
      }
    } else if (grossKg != null) {
      structuredSpecs.push({ key: specLabels.weightGross, value: `${grossKg} kg` })
    }
    if (structuredSpecs.length > 0) specs = [...structuredSpecs, ...specs]

    // "Võrdle tooteid" picker (compareItem.specs): KANOONILISED compare_specs (metadata.specs)
    // → ühilduvad väljad (Võimsus/Max.rõhk/... ET metric), MITTE toore parseSpecs (Tank Capacity/
    // Horsepower raw, imperial, inglise). Nii 2 toote väljad ÜHTIVAD → võrreldavad. Sama allikas
    // mis SpecComparisonTable. Struktureeritud Mõõdud+Kaal alati kaasa; fallback = toore parseSpecs.
    // GENEERILINE: näita IGA toote OMA metadata.specs väljad (mitte hardcoded kompressori-loend).
    // Nii inverter → inverteri väljad (lainekuju/THD/sisendpinge), kompressor → kompressori, pump → pumba.
    // Jagatud sõnavara-väljad esimesena (ristlõikav järjekord), tüübi-spetsiifilised järel.
    // Label: keele-profiili specLabels kaardist (HARD RULE #14, SSoT config/locales/<xx>.json);
    // tundmatu võti → humanize snake_case (nt "pinge_sisend" → "Pinge sisend").
    const CANON_FIRST = ["voimsus", "pinge", "kaal", "poorlemiskiirus", "rpm", "rohk", "max_rohk", "maht", "paagi_maht", "ohuvool", "vooluhulk", "myra", "materjal", "maarimine"]
    const humanize = (k: string) => { const s = k.replace(/_/g, " ").trim(); return s.charAt(0).toUpperCase() + s.slice(1) }
    // #3 Sulgude-lihv (KONSERVATIIVNE): eemalda AINULT exact-identne kordus ("1800 W (1800W)",
    // "8 bar (8 bar)", "1400 W (1400 W US)"). KASULIKUD teisendused (imperiaal HP/PSI/tolli, °F)
    // + vahemikud ("10 kg (5–10 kg)") JÄÄVAD. Kuva-tasand (andmed puutumata, pööratav).
    const cleanParens = (d: string): string => {
      const m = d.match(/^(.+?)\s*\(([^)]+)\)\s*$/)
      if (!m) return d
      const outside = m[1].trim(), inside = m[2].trim()
      if (/[-–]|kuni/i.test(inside)) return d // vahemik → jäta
      const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "").replace(",", ".")
      const ni = norm(inside).replace(/us$/, "") // "1400 W US" → "1400w"
      return ni === norm(outside) ? outside : d // exact-identne → eemalda sulg
    }
    const compareSpecsMap: Record<string, string> = {}
    const canon = metadata.specs as Record<string, { v?: number; d?: string } | string | null> | undefined
    if (canon && typeof canon === "object") {
      const allKeys = Object.keys(canon)
      const ordered = [...CANON_FIRST.filter((k) => k in canon), ...allKeys.filter((k) => !CANON_FIRST.includes(k))]
      for (const k of ordered) {
        if (k === "kaal") continue // kaal käib structuredSpecs kaudu (Kaal (neto)/Pakendiga kaal) — väldi dubleerivat "Kaal" rida
        const val = canon[k]
        if (val == null) continue
        const rawDisp = typeof val === "string" ? val : (val.d || (typeof val.v === "number" ? String(val.v) : ""))
        const disp = cleanParens(rawDisp)
        if (!disp) continue
        const label = specLabels[k] || humanize(k)
        compareSpecsMap[label] = disp
      }
    }
    for (const s of structuredSpecs) compareSpecsMap[s.key] = s.value // Mõõdud + Kaal (alati head)
    if (Object.keys(compareSpecsMap).length === 0) for (const s of specs) compareSpecsMap[s.key] = s.value // fallback

    // Manuals
    const manualLinks = [...media.manuals]
    const manualKeys = ["manuals", "manual_urls", "pdfs", "pdf_urls", "manual_files"]
    for (const key of manualKeys) {
      const value = metadata[key]
      if (Array.isArray(value)) {
        value.forEach((item, index) => {
          if (typeof item === "string" && item.includes(".pdf")) {
            manualLinks.push({ label: `Manual ${index + 1}`, href: item })
          } else if (item && typeof item === "object") {
            const row = item as Record<string, unknown>
            const href = stringifyScalar(row.url) || stringifyScalar(row.href) || stringifyScalar(row.path)
            if (href) manualLinks.push({ label: stringifyScalar(row.label) || `Manual ${index + 1}`, href })
          }
        })
      }
    }
    const uniqueManuals = manualLinks.filter((item, index, array) =>
      array.findIndex((c) => c.href === item.href) === index
    )

    // Breadcrumb — spec §3.5: autoritatiivne allikas on taxonomy SSoT
    // (category-tree.generated.json), mitte Medusa parent_category walk.
    // Põhjus: Medusa DB sisaldab 53 L1 (31 legacy + 22 v3) — parent_category
    // ahel võib lõppeda legacy rootis → drift. SSoT puu teab ainult 22 v3 L1.
    //
    // Valime esimese handle'i mis eksisteerib SSoT-s:
    //   1. meiliHit.taxonomy.ancestors (autoritatiivne leaf→root, resolver v2
    //      poolt arvutatud puu järgi — ainuke allikas, mis ALATI pöördub SSoT-sse)
    //   2. meiliHit.category_handles (Meili doc legacy candidates, sisaldab
    //      ka mitte-SSoT handleid — firstKnownHandle filtreerib nad välja)
    //   3. product.categories[].handle (Medusa links, järjekord juhuslik,
    //      Store API võib tagastada tühja listi kui kategooria pole publitseeritud)
    const taxonomyAncestors: string[] = meiliHit?.taxonomy?.ancestors || []
    const meiliCandidates: string[] = meiliHit?.category_handles || []
    const medusaCandidates: string[] = (product.categories || []).map((c) => c.handle).filter(Boolean)
    const candidates = [...taxonomyAncestors, ...meiliCandidates, ...medusaCandidates]
    const canonicalNode = deepestKnownHandle(candidates)

    // Breadcrumb trail from SSoT only — NEVER fall back to VEVOR taxonomy.
    // Invariant 1 (§1) + INV-31: "portaalis on täpselt üks taksonoomia".
    // If the product has no v3 category yet, breadcrumb stays empty; the
    // product should surface in the review queue, not leak VEVOR paths.
    const productTypeTrail: Array<{ name: string; handle: string }> = canonicalNode
      ? getBreadcrumbTrail(canonicalNode.handle, locale)
      : []

    // Descriptions — locale-aware. For ET, prefer localizedDescription (metadata.description_et
    // or MeiliHit description_et). Sanitized HTML variants are EN-only right now; ET goes through
    // runtime sanitize on the plain-text translation.
    // EN-MASTER: pikk kirjeldus eelistab PUHASTATUD description_en_clean'i (meie display-kvaliteet proosa),
    // fallback toorele VEVOR-dumbile. Clean tuleb SAMA allikast + SAMA EN_MASTER_INDEX-väravaga kui
    // localizedDescription (meiliHit.description_en_clean või metadata.description_en_clean; gate off → null).
    // Kui clean on käigus → sanitize clean'i; kui toores fallback → eelista pre-arvutatud sanitized_description
    // (mis on TOORES VEVOR-HTML — EI sobiks clean'i peale). Nii EI leki vigane/toores clean enne gate'i.
    const enCleanDesc = locale !== "et" && EN_MASTER_ON
      ? (((meiliHit as { description_en_clean?: string } | null)?.description_en_clean?.trim() || metaDescEnClean) || null)
      : null
    const mainDescriptionRaw = locale === "et"
      ? (localizedDescription || product.description || feedEntry?.descriptionHtml || null)
      : (enCleanDesc || product.description || feedEntry?.descriptionHtml || null)
    const mainSanitized = (locale === "et" || enCleanDesc)
      ? sanitizeHtml(mainDescriptionRaw || "")
      : (typeof metadata.sanitized_description === "string" && metadata.sanitized_description.length > 10
        ? metadata.sanitized_description
        : sanitizeHtml(mainDescriptionRaw || ""))
    // Structure plain <br>-separated text into <p>+<ul> for the fallback case.
    const mainDescriptionHtml = mainSanitized.includes("<p>") || mainSanitized.includes("<h")
      ? mainSanitized
      : structureMainDescription(mainSanitized)

    // Selling points — ET overlay if locale=et and metadata.selling_point_N_et present;
    // each slot independently falls back to EN if its ET twin is missing.
    const defaultSellingPoints: string[] = Array.isArray(metadata.selling_points) && metadata.selling_points.length > 0
      ? (metadata.selling_points as string[])
      : feedEntry?.sellingPoints || []
    const sellingPoints: string[] = locale !== "en"
      ? [1, 2, 3, 4, 5]
          .map((i) => {
            const loc = metadata[`selling_point_${i}_${locale}`]
            return typeof loc === "string" && loc.trim() ? loc : defaultSellingPoints[i - 1] || ""
          })
          .filter(Boolean)
      : defaultSellingPoints

    let richDescription: string | null = null
    // Locale-aware: eelista ET rich-description'i kui locale=et ja tõlge olemas
    // (tõlke-pipeline kirjutab metadata.sanitized_rich_description_et). Fallback EN.
    const richEt = locale !== "en" && typeof metadata[`sanitized_rich_description_${locale}`] === "string" && (metadata[`sanitized_rich_description_${locale}`] as string).length > 50
      ? (metadata[`sanitized_rich_description_${locale}`] as string) : null
    if (richEt) {
      richDescription = beautifyRichDescription(sanitizeHtml(richEt))
    } else if (typeof metadata.sanitized_rich_description === "string" && metadata.sanitized_rich_description.length > 50) {
      // Re-run sanitizeHtml — the pre-computed version may have been stored
      // before newer sanitize rules (e.g. orphan CSS selector stripping)
      // were added. Runtime re-sanitize is cheap (~5ms).
      richDescription = beautifyRichDescription(sanitizeHtml(metadata.sanitized_rich_description))
    } else {
      const rawRich = typeof metadata.rich_description === "string" && metadata.rich_description.length > 50
        ? metadata.rich_description : null
      if (rawRich) {
        let cleaned = rawRich
          .replace(/<!--\s*h5\s*-->[\s\S]*$/gi, "")
          .replace(/<div[^>]*class="m-banner"[^>]*>[\s\S]*?<\/div>\s*<\/div>/gi, "")
          .replace(/<img[^>]*src=["'][^"']*vevor-bmp-prm[^"']*["'][^>]*\/?>/gi, "")
          .replace(/<img[^>]*src=["'][^"']*boutique-banner[^"']*["'][^>]*\/?>/gi, "")
          .replace(/VEVOR is a leading brand[\s\S]*?global members\./gi, "")
          .replace(/Along with thousands[\s\S]*?global members\./gi, "")
          .replace(/<img[^>]*src=["'][^"']*-m\.[^"']*["'][^>]*\/?>/gi, "")
        const seenImgUrls = new Set<string>()
        cleaned = cleaned.replace(/<img[^>]*src=["']([^"'>]+)["'][^>]*\/?>/gi, (match, src) => {
          if (seenImgUrls.has(src)) return ""
          seenImgUrls.add(src)
          return match
        })
        richDescription = beautifyRichDescription(sanitizeHtml(cleaned))
      }
    }

    const categoryId = product.categories?.[0]?.id || null
    const meiliCategoryHandles: string[] = meiliHit?.category_handles || []
    const categoryHandle = product.categories?.[0]?.handle || meiliCategoryHandles[0] || null
    const productTypeL1 = (stringifyScalar(metadata.vevor_product_type) || feedEntry?.productType || "")
      .split(">")[0].trim()

    const priceFormatted = price ? formatPrice(price.calculated_amount, price.currency_code, locale) : ""

    // Saadavus SAMAST tõe-allikast mis kategooria-kaart: Meili `in_stock` (feed-juhitud,
    // isOosFromFeed). Enne luges tooteleht Medusa dummy inventory=100 → alati "Laos" + ostunupp,
    // ka churned toodetel (split-brain).
    //
    // MEILI-MAAS FALLBACK (meiliHit === null): EI eelda enam "laos" (oleks OOS-risk →
    // klient saaks osta tarnimatu toote). Tõe-allika valik Meili-maas:
    //   1. FEED-CACHE (feedEntry) kui olemas — SAMA lokaalne JSON + SAMA predikaat, mille
    //      põhjal feed-sync.sh Meili `in_stock`'i seab (identne feed-tõde, Meili-sõltumatu).
    //   2. Muidu → false (BLOKEERI ost). Medusa store-API `inventory_quantity` EI kõlba
    //      siin: churned toodetel tagastab dummy 100 (split-brain, tõestatud) + veab kaasa
    //      `calculated_price` pricing-mooduli (= cart-stall juur). "Laoseis teadmata → ei saa
    //      osta" on neutraalne ja OHUTU, parem kui "eelda laos → tarnimatu ost".
    // NB: server-pool reservatsioon EI ole usaldusväärne topeltkaitse feed-churned OOS-ile —
    //     Medusa oma inventory näeb dummy 100, mitte feed-tõde 0 → UI/feed-värav on AINUS kaitse.
    // ÜKS tõde: sama deriveInStock SSoT, mida JsonLd `availability` kasutab (SEO/Google Shopping).
    // OUTLET (bug 2, Tarmo 2026-12-30): oma-lao toode EI järgi feed-loogikat. Värske Outlet-toode
    // pole veel Meilis → deriveInStock → false → "Ajutiselt otsas" (vale). Loe OMA inventuurist:
    // saadaval → "Laos"; müüdud (qty 0) → "Müüdud" (panel otsustab isOutlet lipuga). Live-fetch
    // (cache off). Null (viga/puudu) → vaikimisi saadaval (müügi-409 kaitseb ületarbimise eest).
    const isOutlet = metadata.outlet === true
    let outletStock: { available: boolean } | null = null
    if (isOutlet) {
      outletStock = await getOutletStock(product.handle)
    }

    // OMA-LAO ELUS LUGEMINE (Järk 2, Tarmo 2026-12-31): feed-tootel VÕIB olla oma laoseisu
    // (xl_stock_cost). Elus lugemine (SSoT = /store/xl-own-stock) — EI sõltu Meili värskusest
    // (deploy ei reindekseeri → Meili `in_stock` võib olla stale). own>0 → force "Laos" + "Meie
    // laost" + lühem tarne (a) JA püsib müügis feed-churnil (e). Outleti-tootel EI loe (Outletil
    // oma loogika). Viga/puudu → ownQty=0 → tavaline feed-tõde. Bränd-agnostiline.
    const variantSku = (variant?.sku ? String(variant.sku).trim() : "") || null
    let ownQty = 0
    if (!isOutlet && variantSku) {
      const ownMap = await getOwnStock([variantSku])
      ownQty = Math.max(0, Math.floor(Number(ownMap[variantSku]) || 0))
    }
    const hasOwnStock = ownQty > 0

    const feedInStock: boolean | undefined = isOutlet
      ? (outletStock ? outletStock.available : true)
      : hasOwnStock
        ? true // oma laoseis > 0 → ALATI saadaval (feed-tõest sõltumatu, e-stsenaarium)
        : deriveInStock({
            meiliHit: meiliHit as { in_stock?: boolean } | null,
            feedEntry,
          })
    // Müüdud = Outlet JA oma-inventuur tõendab otsas (null-fetch EI ole "müüdud" → ära näita vääralt).
    const outletSold: boolean = isOutlet && outletStock !== null && outletStock.available === false

    // "Viimased tükid" — feed-kogus 1–2 (SSoT feedEntryLowStockQty). Puhver N=0 (müü kõik),
    // AGA madal feed-kogus → badge. Gate: AINULT kui feedInStock===true (muidu panel näitab
    // "Otsas" → badge peidus, väldib vastuolu). Meili-maas (feedInStock feed-cache'ist) töötab ka.
    const lowStockQty: number | null = feedInStock === true ? feedEntryLowStockQty(feedEntry) : null

    return NextResponse.json({
      product: {
        id: product.id,
        handle: canonicalHandle,
        title: product.title,
        thumbnail: product.thumbnail,
        variants: product.variants || [],
        options: product.options,
        categories: product.categories,
        in_stock: feedInStock,
        // LÜNK 1b: erista "Väljamüüdud" (archived) vs "Ajutiselt otsas" (in_stock=false ¬archived).
        archived: (meiliHit as { archived?: boolean } | null)?.archived === true,
        // "Viimased tükid" badge (feed-kogus 1–2); null = ära näita.
        lowStockQty,
        // OUTLET oma-lao lipud (bug 2): isOutlet → panel kasutab "Müüdud"/oma-ladu loogikat,
        // EI näita KUNAGI "Teata kui saabub". outletSold → "Müüdud" (vs "Ajutiselt otsas").
        isOutlet,
        outletSold,
        // OMA-LAO elus lipp (Järk 2): qty>0 → tooteleht näitab "Meie laost" + lühemat tarneaega.
        // null/0 → tavaline feed-/dropship-kuva. Bränd-agnostiline, SSoT /store/xl-own-stock.
        ownStock: hasOwnStock ? { qty: ownQty } : null,
      },
      localizedTitle,
      // Bränd (SSoT = indekseerija brand/brand_name, bränd-agnostiline: tundmatu → ""/"").
      // PDP "Bränd: X" link kasutab slug'i → /{locale}/otsing?filters=brand:<slug>.
      brand: (meiliHit as { brand?: string } | null)?.brand || "",
      brandName: (meiliHit as { brand_name?: string } | null)?.brand_name || "",
      // OUTLET (tagastatud ühik → uus Outlet-toode). metadata.outlet=true → seisund + puudus
      // tootelehel; seadusjärgne taganemine/pretensioon kehtib, v.a kirjeldatud puudused.
      outlet: metadata.outlet
        ? (() => {
            const code = String(metadata.outlet_condition || "")
            const c = OUTLET_CONDITIONS.find((x) => x.code === code)
            return {
              condition: code,
              conditionLabel: c ? (locale === "et" ? c.et : c.en) : code,
              requiresDetail: c ? c.requires_defect_detail : false,
              defect: String(metadata.outlet_defect || ""),
            }
          })()
        : null,
      images,
      specs,
      sellingPoints,
      mainDescriptionHtml,
      richDescription,
      manualLinks: uniqueManuals,
      productTypeTrail,
      categoryId,
      categoryHandle,
      categoryHandles: meiliCategoryHandles,
      categoryName: product.categories?.[0]?.name || productTypeTrail[0]?.name || "Category",
      relatedSearchQuery: categoryId ? "" : productTypeL1,
      priceFormatted,
      priceAmount: price?.calculated_amount || 0,
      priceCurrency: price?.currency_code || shopCurrency(),
      originalAmount: price?.original_amount || 0,
      compareItem: {
        id: product.id,
        handle: canonicalHandle,
        title: localizedTitle,
        thumbnail: product.thumbnail || null,
        price: priceFormatted,
        priceAmount: price?.calculated_amount || 0,
        priceCurrency: price?.currency_code || shopCurrency(),
        specs: compareSpecsMap,
      },
      breadcrumbItems: [
        // BUG 7: "Home" tuli locale-sõltumatu konstandina → ET-l näitas inglise sõna. Loe sõnastikust
        // (breadcrumb.home = "Avaleht"/"Home"). HARD #14: uus keel = sõnastiku-kirje, 0 koodimuudatust.
        { name: t(getTranslations(isValidLocale(locale) ? locale : defaultLocale), "breadcrumb.home"), url: `https://xlmarket.ee/${locale}` },
        ...productTypeTrail.map((seg) => ({
          name: seg.name,
          url: `https://xlmarket.ee${categoryPath(locale as "et" | "en", seg.handle)}`,
        })),
        // Toote-nimi = viimane element (current-page, mitteklõpsatav). Ilma selleta
        // märgiks render viimase KATEGOORIA (L3) current'iks → L3 poleks klõpsatav.
        { name: localizedTitle, url: `https://xlmarket.ee/${locale}/toode/${canonicalHandle}` },
      ],
    }, {
      headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" },
    })
  } catch (e) {
    console.error("Product API error:", e)
    return NextResponse.json({ error: "Server error" }, { status: 500 })
  }
}
