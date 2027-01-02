import { NextRequest, NextResponse } from 'next/server'
import slugRedirectsData from './lib/slug-redirects.generated.json'
import { productHandleRedirectPath } from './lib/redirect-match'
// locale-list SSoT (HARD #14) — lib/locales.ts on sõltuvusvaba (Edge-ohutu).
import { locales, defaultLocale } from './lib/locales'
// Meili-filtri valideerimine (zero-dep, Edge/Node-ohutu) base→lokaliseeritud 301 jaoks.
import { isSafeHandleToken, escapeMeiliFilterValue } from './lib/filter-safe'

// Node-runtime (mitte Edge): loeb runtime-env MEILISEARCH_HOST ("http://meili:7700",
// Coolify-poolt jooksu-ajal) + jõuab sisemise Meili-teenuseni täpselt nagu server-
// komponendid. Edge inline'iks env build-ajal → tundmatu. HARD #14: 0 koodi uue keele jaoks.
export const runtime = 'nodejs'

const MEILI_HOST = process.env.MEILISEARCH_HOST || process.env.MEILI_INTERNAL_URL || 'http://127.0.0.1:7700'
const MEILI_KEY = process.env.MEILISEARCH_KEY || ''

/**
 * Base-handle → lokaliseeritud-handle kanooniline sihtmärk (päris-301 middleware'is).
 *
 * MIKS middleware, mitte lehel: in-page permanentRedirect() annab META-REFRESHI (mitte
 * HTTP 301), sest generateMetadata flushib <head> ENNE kui lehe-redirect jõuab visata.
 * Middleware jookseb ENNE igasugust renderdust → päris 301. (Googlebot/Bingbot said
 * in-page variandis samuti 200+meta-refresh — tõestatud.)
 *
 * Skaleerub (HARD #6): AINULT /toode/ teedel → Meili-lookup piiratud tootelehtedega
 * (kategooriad/avaleht ei käivita). Meili sisepäring ~1-3ms, skaleerub 100×.
 * Fail-safe: Meili maas / timeout (1.5s) / viga → null → base-leht serveeritakse
 * (canonical + hreflang osutavad ikka õigele keeleversioonile). Ei lõhu navigatsiooni.
 */
async function localizedProductCanonical(handle: string, locale: string): Promise<string | null> {
  if (!isSafeHandleToken(handle)) return null
  const v = escapeMeiliFilterValue(handle)
  const filter = `handle = "${v}" OR handle_et = "${v}" OR handle_en = "${v}" OR handle_ru = "${v}"`
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 1500)
  try {
    const res = await fetch(`${MEILI_HOST}/indexes/products/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(MEILI_KEY ? { Authorization: `Bearer ${MEILI_KEY}` } : {}),
      },
      body: JSON.stringify({
        filter: [filter],
        limit: 1,
        attributesToRetrieve: ['handle', 'handle_et', 'handle_en', 'handle_ru'],
      }),
      signal: ctrl.signal,
    })
    if (!res.ok) return null
    const data = await res.json()
    const hit = data?.hits?.[0]
    if (!hit) return null
    // getProductHandle SSoT-loogika (lib/meilisearch.ts): non-base locale → handle_<loc> kui
    // string+mittetühi, muidu base handle. 0 koodi uue keele jaoks (väli-nimi keelest).
    const loc = hit['handle_' + locale]
    const canonical = (typeof loc === 'string' && loc) ? loc : hit.handle
    return (typeof canonical === 'string' && canonical) ? canonical : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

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

export async function middleware(request: NextRequest) {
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

    // Base→lokaliseeritud handle kanooniline 301 (AINULT /toode/). Vanad staging-URL-id
    // (/{locale}/toode/{base}) → uus lokaliseeritud handle. Sise-navigatsioon emiteerib
    // juba lokaliseeritud handle'i → canonical===handle → lookup annab null-redirecti (no-op).
    const prodPrefix = `/${locale}${PRODUCT_PREFIX}`
    if (pathname.startsWith(prodPrefix)) {
      const after = pathname.slice(prodPrefix.length)
      const slashIdx = after.indexOf('/')
      const handle = slashIdx === -1 ? after : after.slice(0, slashIdx)
      const rest = slashIdx === -1 ? '' : after.slice(slashIdx)
      if (handle) {
        const canonical = await localizedProductCanonical(handle, locale)
        if (canonical && canonical !== handle) {
          const url = request.nextUrl.clone()
          url.pathname = `${prodPrefix}${canonical}${rest}`
          return NextResponse.redirect(url, 301)
        }
      }
    }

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
