/**
 * CMS client — fetches page content from Medusa /store/cms/:key with ISR caching.
 * Falls back to static JSON snapshots (storefront/lib/cms-fallback/) if Medusa is down.
 *
 * Types here mirror backend/src/modules/cms/schemas.ts — keep in sync.
 */

export type CmsSlide = {
  badge: string
  title: string
  text: string
  cta: string
  ctaHref: string
  bg: string
}

export type CmsPromo = {
  tag: string
  tagTone: "amber" | "red" | "green" | "navy"
  title: string
  sub: string
  image?: string
  bg?: string
  href: string
}

export type HomepageContent = {
  slides: CmsSlide[]
  promos: CmsPromo[]
  nav_short_names: Record<string, string>
}

export type CmsKit = {
  slug: string
  name: string
  priceFrom: number
  icon: string
  tagline: string
  includes: string[]
  image: string
}

export type StarterKitsContent = {
  kits: CmsKit[]
}

export type LegalPageContent = {
  title: string
  effective_date: string
  body_md: string
}

export type PlainPageContent = {
  title: string
  body_md: string
}

export type GlobalContent = {
  company_name: string
  reg_number: string
  vat_number: string
  email_info: string
  email_b2b: string
  phone: string
  address: string
  domain: string
  slogan: string
}

const MEDUSA_URL = process.env.NEXT_PUBLIC_MEDUSA_URL || "http://127.0.0.1:9001"
const MEDUSA_KEY = process.env.NEXT_PUBLIC_MEDUSA_KEY || ""

async function fetchCmsPage<T>(key: string, locale: string, revalidate = 60): Promise<T | null> {
  try {
    const url = `${MEDUSA_URL}/store/cms/${key}?locale=${encodeURIComponent(locale)}`
    const res = await fetch(url, {
      next: { revalidate, tags: [`cms:${key}:${locale}`, `cms:${key}`] },
      headers: MEDUSA_KEY ? { "x-publishable-api-key": MEDUSA_KEY } : {},
    })
    if (!res.ok) return null
    const data = (await res.json()) as { content: T }
    return data.content
  } catch {
    return null
  }
}

async function loadFallback<T>(key: string, locale: string = "en"): Promise<T | null> {
  // Proovi locale-spetsiifilist fallback'i (nt legal-terms.et.json), siis baasi (legal-terms.json).
  for (const name of [`${key}.${locale}`, key]) {
    try {
      const mod = await import(`./cms-fallback/${name}.json`)
      return mod.default as T
    } catch {
      // proovi järgmist
    }
  }
  return null
}

async function getPage<T>(key: string, locale: string = "en"): Promise<T | null> {
  const live = await fetchCmsPage<T>(key, locale)
  if (live !== null) return live
  return loadFallback<T>(key, locale)
}

export async function getHomepageCms(locale: string = "en"): Promise<HomepageContent | null> {
  return getPage<HomepageContent>("homepage", locale)
}

export async function getStarterKitsCms(locale: string = "en"): Promise<StarterKitsContent | null> {
  return getPage<StarterKitsContent>("starter-kits", locale)
}

// Ettevõtte-andmete SSoT fallback (kui ei live CMS ega global.*.json ei vasta).
// Kattub global.et.json-iga; hoitakse siin, et juriidilised lehed ei jääks kunagi tokenitega.
const COMPANY_FALLBACK: GlobalContent = {
  company_name: "Roland Kaubandus OÜ",
  reg_number: "10327682",
  vat_number: "EE100217007",
  email_info: "info@xlmarket.ee",
  email_b2b: "b2b@xlmarket.ee",
  phone: "+372 53 434 434",
  address: "Pärnu mnt 211, 11624 Tallinn",
  domain: "xlmarket.ee",
  slogan: "Profitööriistad poole hinnaga",
}

// Asendab juriidilise teksti {{token}}-id ettevõtte SSoT-andmetega (getGlobalCms).
// Ettevõtte andmeid EI kirjutata kätega igasse teksti — üks tõde, mitu lehte (HARD RULE #5).
function interpolateCompany(md: string, g: GlobalContent): string {
  return md
    .replace(/\{\{company_name\}\}/g, g.company_name)
    .replace(/\{\{reg_number\}\}/g, g.reg_number)
    .replace(/\{\{vat_number\}\}/g, g.vat_number)
    .replace(/\{\{email_info\}\}/g, g.email_info)
    .replace(/\{\{email_b2b\}\}/g, g.email_b2b)
    .replace(/\{\{phone\}\}/g, g.phone)
    .replace(/\{\{address\}\}/g, g.address)
    .replace(/\{\{domain\}\}/g, g.domain)
}

export async function getLegalPage(
  slug: "terms" | "privacy" | "shipping" | "returns" | "cookies",
  locale: string = "en"
): Promise<LegalPageContent | null> {
  const page = await getPage<LegalPageContent>(`legal-${slug}`, locale)
  if (page === null) return null
  const g = (await getGlobalCms(locale)) ?? (await getGlobalCms("et")) ?? COMPANY_FALLBACK
  return { ...page, body_md: interpolateCompany(page.body_md, g) }
}

export async function getPlainPage(
  slug: "about" | "contact",
  locale: string = "en"
): Promise<PlainPageContent | null> {
  return getPage<PlainPageContent>(slug, locale)
}

export async function getGlobalCms(locale: string = "en"): Promise<GlobalContent | null> {
  return getPage<GlobalContent>("global", locale)
}
