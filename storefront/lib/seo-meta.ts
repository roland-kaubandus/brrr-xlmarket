import { locales, defaultLocale } from "./locales"

// SEO meta-tekstide SSoT (HARD RULE #5: üks transform, kõik kutsujad).
// Kategooria- JA tootelehe generateMetadata läbivad sama masina → iga UUS leht
// saab õige-pikkusega meta automaatselt (render-aegne tuletus = backfill+hook ühes
// kooditeel, eraldi salvestatud-andmete backfilli ei vaja).
//
// HARD RULE #14 (locale): see moodul on KEELE-AGNOSTILINE — töötab teksti peal,
// mitte `locale===` ternaaridega. Kutsuja annab juba õige keele väljad
// (tagline_et/description_et ET-le, *_en EN-le).

export const META_DESC_MAX = 155
export const META_DESC_MIN = 70
export const META_TITLE_MAX = 60

/** Eemalda HTML-märgendid, normaliseeri tühik. */
export function stripHtml(s: string): string {
  return s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()
}

/**
 * Kärbi tekst meta-description jaoks. Võtab VIIMASE lause-piiri (. ! ?) akna sees
 * = ahne: kaasab nii palju TERVIKLAUSEID kui ≤maxLen mahub (Tarmo P5: "kui esimene
 * lause on liiga lühike (<70) → lisa järgmine lause, kui mahub" — tuleb automaatselt,
 * sest valime VIIMASE, mitte esimese piiri).
 *
 * AGA kui parim lause-tulemus jääb alla META_DESC_MIN (nt lühike 1. lause + järgmine
 * lause EI mahu terviklikult ≤maxLen), siis EI tagasta kängus stubi, vaid täidab
 * akna SÕNA-ohutult + ellips (fullum meta > 12-täheline katke). Lausepiirita sama.
 * EI lõika kunagi keset sõna. Keele-agnostiline (sama reegel ET/EN/tulevased keeled).
 */
export function truncateAtSentence(text: string, maxLen = META_DESC_MAX): string {
  const t = text.trim()
  if (t.length <= maxLen) return t
  const slice = t.slice(0, maxLen)
  // Viimane lause-lõpp akna sees (punkt/hüüu/küsimärk + tühik või akna lõpp).
  let lastSentence = -1
  for (const m of slice.matchAll(/[.!?](?=\s|$)/g)) {
    if (m.index !== undefined) lastSentence = m.index
  }
  // Lause-piir OK ainult kui tulemus ≥ META_DESC_MIN; muidu (liiga lühike katke VÕI
  // lausepiir puudub) → täida sõna-ohutult akna lõpuni + ellips.
  if (lastSentence + 1 >= META_DESC_MIN) return slice.slice(0, lastSentence + 1).trim()
  const lastSpace = slice.lastIndexOf(" ")
  const minCut = Math.floor(maxLen / 2)
  const base = lastSpace >= minCut ? slice.slice(0, lastSpace) : slice
  return base.trim().replace(/[.,;:!?–—\-]+$/, "").trim() + "…"
}

/**
 * Meta-description (Tarmo P5, Variant 1): kärbitud KIRJELDUS lause-piiril ≤155.
 * Kirjeldus puudub → fallback. (Tagline EI kasutata meta-descis — Tarmo valik.)
 */
export function metaDescription(
  description: string | null | undefined,
  fallback: string,
): string {
  const d = stripHtml(description || "")
  if (d) return truncateAtSentence(d)
  return fallback
}

/**
 * Meta-title piiritlus ≤60. `templateTail` = mida layout.title.template hiljem lisab
 * (nt " | XLmarket") → arvesta eelarve sisse (muidu renderdatud <title> läheb üle 60
 * JA tekib topelt-saba, kui nimele lisada bränd käsitsi). Tagastab AINULT nime-osa;
 * saidinime lisab template. Üle eelarve → kärbi lause-/sõna-ohutult + ellips.
 */
export function clampTitle(name: string, templateTail = " | XLmarket"): string {
  const budget = META_TITLE_MAX - templateTail.length
  const n = name.trim()
  if (n.length <= budget) return n
  if (budget <= 1) return n.slice(0, Math.max(1, budget))
  const slice = n.slice(0, budget - 1)
  const lastSpace = slice.lastIndexOf(" ")
  const base = lastSpace >= Math.floor(budget / 2) ? slice.slice(0, lastSpace) : slice
  return base.trim() + "…"
}

export const SITE_ORIGIN = "https://xlmarket.ee"

/**
 * hreflang + self-canonical KÕIGILE lehtedele (S4). Marsruudi-slug on KEELE-ÜLENE
 * (kaustanimi = path igas keeles) → sama slug kõigis keeltes. SSoT, et iga leht ei
 * korda alternates-blokki (home/layout/toode/kategooria/haru etalon). slug="" →
 * juur-locale (home).
 *
 * HARD RULE #14: `languages` luuakse `locales`-SSoT peale — uus keel = 0 koodimuudatust
 * (ilmub hreflangi ise). `x-default` → `defaultLocale` (puudus varem — lisatud WP3).
 * Kutsuja annab slug = KOGU path ilma juht-/-ta, nt "toode/abc", "kategooriad/x",
 * "alustajale/y". Kõva prod-domeen nagu etalon-lehtedel.
 */
export function pageAlternates(locale: string, slug: string) {
  const path = slug ? `/${slug}` : ""
  const languages: Record<string, string> = {}
  for (const l of locales) languages[l] = `${SITE_ORIGIN}/${l}${path}`
  languages["x-default"] = `${SITE_ORIGIN}/${defaultLocale}${path}`
  return {
    canonical: `${SITE_ORIGIN}/${locale}${path}`,
    languages,
  }
}

/**
 * hreflang + self-canonical lehtedele, mille SLUG ON KEELE-SÕLTUV (lokaliseeritud handle'id).
 * Toote-leht: iga keeleversioon viitab OMA lokaliseeritud slug'ile (handle_et/en/ru), base fallback.
 * `handleFor(l)` = SSoT getProductHandle(hit, l) → lokaliseeritud alias või base. HARD RULE #14:
 * itereerib `locales`-SSoT peale, 0 per-keele koodi — uus keel ilmub hreflangi ise.
 */
export function pageAlternatesHandles(
  locale: string,
  prefix: string,
  handleFor: (l: string) => string,
) {
  const languages: Record<string, string> = {}
  for (const l of locales) languages[l] = `${SITE_ORIGIN}/${l}/${prefix}/${handleFor(l)}`
  languages["x-default"] = `${SITE_ORIGIN}/${defaultLocale}/${prefix}/${handleFor(defaultLocale)}`
  return {
    canonical: `${SITE_ORIGIN}/${locale}/${prefix}/${handleFor(locale)}`,
    languages,
  }
}
