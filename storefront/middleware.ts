import { NextRequest, NextResponse } from 'next/server'
import slugRedirectsData from './lib/slug-redirects.generated.json'
import { productHandleRedirectPath } from './lib/redirect-match'
// locale-list SSoT (HARD #14) — lib/locales.ts on sõltuvusvaba (Edge-ohutu).
import { locales, defaultLocale } from './lib/locales'

// Paths that should NOT be locale-prefixed
const PUBLIC_FILE = /\.(.*)$/
const EXCLUDED = ['/api/', '/hooks/', '/meili/', '/_next/', '/favicon', '/images/', '/media/', '/og-image', '/robots', '/sitemap', '/xl-admin', '/admin-login', '/admin-konto']

// Category URL segments where slug_redirect applies.
// Extend if new category URL prefixes are introduced.
const REDIRECT_PREFIXES = ['/kategooriad/', '/haru/']
// LÜNK 1b / otsus 4: soft-kustutatud toote 301 → vanem kategooria. Toote-URL, EI ole kategooria.
const PRODUCT_PREFIX = '/toode/'
const CATEGORY_PREFIX = '/kategooriad/'
const LEGACY_SEARCH_SEGMENT = '/search'
const SEARCH_SEGMENT = '/otsing'

// KRIITILINE (browse-cache samm 2a): user-spetsiifilised lehed mida CDN/cache
// EI TOHI KUNAGI cache'ida (muidu serveerid ühe kliendi cart'i/konto teisele).
// Need on "use client" (shell ei sisalda SSR user-data) AGA no-store = defense-
// in-depth + CDN-ohutus. Browse-lehed (toode/kategooriad/otsing) cache'itakse
// ISR'iga (revalidate=3600) — neid SIIN ei puudutata.
const NO_STORE_SEGMENTS = ['ostukorv', 'account', 'tellimus', 'login', 'register', 'vordlus']
function isDynamicUserPath(pathname: string): boolean {
  // /{locale}/{segment}...
  const parts = pathname.split('/').filter(Boolean) // ['et','ostukorv',...]
  return parts.length >= 2 && NO_STORE_SEGMENTS.includes(parts[1])
}

const SLUG_REDIRECTS: Record<string, string> = (slugRedirectsData as {
  redirects: Record<string, string>
}).redirects

// Ajutine (302) tühi-kategooria kollaps: ELUS kategooria, mis on PRAEGU tühi (0 toodet),
// suunatakse vanemasse — AGA kategooria täitub hiljem uuesti, seega AJUTINE (302), mitte 301.
// Päris ümbernimed/merge'd (kustutatud from_slug) jäävad 301 → SLUG_REDIRECTS.
// Võib puududa vanas generated-JSON-is → tühi map (guard).
const SLUG_REDIRECTS_TEMP: Record<string, string> = (slugRedirectsData as {
  temporaryRedirects?: Record<string, string>
}).temporaryRedirects ?? {}

// LÜNK 1b / otsus 4: toote-handle → vanem-kategooria-handle (soft-kustutatud tooted).
// Võib puududa vanas generated-JSON-is → tühi map (guard).
const PRODUCT_REDIRECTS: Record<string, string> = (slugRedirectsData as {
  productRedirects?: Record<string, string>
}).productRedirects ?? {}

// P11 (migration 013): toote-handle MUUTUMINE → uus toote-handle (/toode/{vana} → /toode/{uus}).
// Nt SPU-splitt muudab handle'it. Eri nimeruum kui PRODUCT_REDIRECTS (see → kategooria).
// Võib puududa vanas generated-JSON-is → tühi map (guard).
const PRODUCT_HANDLE_REDIRECTS: Record<string, string> = (slugRedirectsData as {
  productHandleRedirects?: Record<string, string>
}).productHandleRedirects ?? {}

/**
 * If `pathname` points to a category URL whose handle has been renamed,
 * return the rewritten pathname; otherwise return null.
 *
 * Input examples:
 *   /et/kategooriad/appliances          -> /et/kategooriad/horeca-food-service
 *   /en/haru/outdoors                   -> /en/haru/outdoor-power-landscaping
 *   /et/kategooriad/horeca-food-service -> null (already v3 slug)
 */
function categorySlugRedirect(
  pathname: string,
): { pathname: string; status: 301 | 302 } | null {
  // Match /{locale}{prefix}{handle}[/{rest}]
  for (const locale of locales) {
    for (const prefix of REDIRECT_PREFIXES) {
      const base = `/${locale}${prefix}`
      if (!pathname.startsWith(base)) continue

      const after = pathname.slice(base.length)
      const slashIdx = after.indexOf('/')
      const handle = slashIdx === -1 ? after : after.slice(0, slashIdx)
      const rest = slashIdx === -1 ? '' : after.slice(slashIdx)

      // Päris ümbernimi/merge (kustutatud from_slug) → 301 (püsiv).
      const permanent = SLUG_REDIRECTS[handle]
      if (permanent) return { pathname: `${base}${permanent}${rest}`, status: 301 }

      // Elus kategooria, praegu tühi → 302 (ajutine; täitub hiljem uuesti, self-heal).
      const temporary = SLUG_REDIRECTS_TEMP[handle]
      if (temporary) return { pathname: `${base}${temporary}${rest}`, status: 302 }

      return null
    }
  }
  return null
}

/**
 * If `pathname` points to a soft-removed product URL whose handle has a
 * recorded redirect target, return the parent-category pathname; else null.
 *
 *   /et/toode/old-archived-product -> /et/kategooriad/v4-tooriistad-...-kruustangid
 *
 * LÜNK 1b / otsus 4: >365p arhiveeritud tooted soft-kustutatakse; nende /toode/URL
 * suunatakse 301-ga vanemasse kategooriasse (SEO säilib, MITTE 404).
 */
function productSlugRedirect(pathname: string): string | null {
  for (const locale of locales) {
    const base = `/${locale}${PRODUCT_PREFIX}`
    if (!pathname.startsWith(base)) continue
    const after = pathname.slice(base.length)
    const slashIdx = after.indexOf('/')
    const handle = slashIdx === -1 ? after : after.slice(0, slashIdx)
    const target = PRODUCT_REDIRECTS[handle]
    if (!target) return null
    return `/${locale}${CATEGORY_PREFIX}${target}`
  }
  return null
}

/**
 * P11: if `pathname` is a product URL whose handle was renamed (e.g. SPU-split),
 * return the new product URL; else null. Runs BEFORE productSlugRedirect so a
 * re-slugged product points at its live successor (not its parent category).
 * Pure matching lives in lib/redirect-match (unit-tested without next/server).
 *
 *   /et/toode/old-handle -> /et/toode/new-handle
 */
function productHandleRedirect(pathname: string): string | null {
  return productHandleRedirectPath(pathname, locales, PRODUCT_PREFIX, PRODUCT_HANDLE_REDIRECTS)
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl

  // Skip public files and API routes
  if (
    PUBLIC_FILE.test(pathname) ||
    EXCLUDED.some(p => pathname.startsWith(p))
  ) {
    return NextResponse.next()
  }

  // P11 — product handle-change 301s (re-slug, e.g. SPU-split): /toode/{old} → /toode/{new}.
  // Runs BEFORE productSlugRedirect so a renamed product points at its live successor.
  const productHandleRewritten = productHandleRedirect(pathname)
  if (productHandleRewritten) {
    const url = request.nextUrl.clone()
    url.pathname = productHandleRewritten
    return NextResponse.redirect(url, 301)
  }

  // Product slug 301s — soft-removed products redirect to their parent category.
  const productRewritten = productSlugRedirect(pathname)
  if (productRewritten) {
    const url = request.nextUrl.clone()
    url.pathname = productRewritten
    return NextResponse.redirect(url, 301)
  }

  // Category slug redirects (runs before locale detection because URL is already locale-prefixed).
  // Päris ümbernimi → 301 (püsiv); elus+tühi kategooria kollaps → 302 (ajutine, täitub uuesti).
  const rewritten = categorySlugRedirect(pathname)
  if (rewritten) {
    const url = request.nextUrl.clone()
    url.pathname = rewritten.pathname
    return NextResponse.redirect(url, rewritten.status)
  }

  // Legacy English search URLs should keep working after the Estonian route rename.
  if (pathname === LEGACY_SEARCH_SEGMENT || pathname.startsWith(`${LEGACY_SEARCH_SEGMENT}/`)) {
    const url = request.nextUrl.clone()
    url.pathname = `${SEARCH_SEGMENT}${pathname.slice(LEGACY_SEARCH_SEGMENT.length)}`
    return NextResponse.redirect(url, 301)
  }

  for (const locale of locales) {
    const localizedLegacySearch = `/${locale}${LEGACY_SEARCH_SEGMENT}`
    if (pathname === localizedLegacySearch || pathname.startsWith(`${localizedLegacySearch}/`)) {
      const url = request.nextUrl.clone()
      url.pathname = `/${locale}${SEARCH_SEGMENT}${pathname.slice(localizedLegacySearch.length)}`
      return NextResponse.redirect(url, 301)
    }
  }

  // Spec F4.8 — /haru/ is a duplicate of /kategooriad/. Permanently redirect.
  for (const locale of locales) {
    const haruPrefix = `/${locale}/haru/`
    if (pathname.startsWith(haruPrefix) || pathname === `/${locale}/haru`) {
      const url = request.nextUrl.clone()
      url.pathname = pathname.replace(`/${locale}/haru`, `/${locale}/kategooriad`)
      return NextResponse.redirect(url, 301)
    }
  }

  // Check if pathname already has a locale
  const pathnameHasLocale = locales.some(
    locale => pathname.startsWith(`/${locale}/`) || pathname === `/${locale}`
  )

  if (pathnameHasLocale) {
    const locale = pathname.split('/')[1]
    const response = NextResponse.next()
    response.cookies.set('NEXT_LOCALE', locale, {
      maxAge: 60 * 60 * 24 * 365,
      path: '/',
      sameSite: 'lax',
    })
    // User-spetsiifilised lehed: keela igasugune cache (CDN + brauser).
    if (isDynamicUserPath(pathname)) {
      response.headers.set('Cache-Control', 'private, no-store, max-age=0, must-revalidate')
    }
    return response
  }

  // Determine locale: cookie > default
  const cookieLocale = request.cookies.get('NEXT_LOCALE')?.value
  const locale = (cookieLocale && (locales as readonly string[]).includes(cookieLocale))
    ? cookieLocale
    : defaultLocale

  // Redirect to locale-prefixed path
  const url = request.nextUrl.clone()
  url.pathname = `/${locale}${pathname}`

  const response = NextResponse.redirect(url)
  response.cookies.set('NEXT_LOCALE', locale, {
    maxAge: 60 * 60 * 24 * 365,
    path: '/',
    sameSite: 'lax',
  })
  return response
}

export const config = {
  matcher: [
    '/((?!api|hooks|meili|_next/static|_next/image|favicon|images|media|og-image|robots|sitemap).*)',
  ],
}
