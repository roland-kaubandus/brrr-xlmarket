/**
 * redirect-match.ts — pure path-matching helpers for middleware redirects.
 *
 * Extracted so the matching logic is unit-testable WITHOUT importing `next/server`
 * (middleware.ts pulls NextRequest/NextResponse at module load → cannot be imported
 * in a plain node:test). P11 (migration 013) product handle-change 301 uses this.
 *
 * Locale-agnostic (HARD RULE #14): callers pass the `locales` array; no hard-coded language.
 */

export interface ProductPrefixMatch {
  locale: string
  base: string // `/${locale}${productPrefix}` — e.g. "/et/toode/"
  handle: string // the product handle segment
  rest: string // anything after the handle (incl. leading "/"), e.g. "" or "/something"
}

/**
 * Match `/{locale}{productPrefix}{handle}[/{rest}]`. Returns the parsed parts or null.
 */
export function matchProductPrefix(
  pathname: string,
  locales: readonly string[],
  productPrefix: string,
): ProductPrefixMatch | null {
  for (const locale of locales) {
    const base = `/${locale}${productPrefix}`
    if (!pathname.startsWith(base)) continue
    const after = pathname.slice(base.length)
    const slashIdx = after.indexOf('/')
    const handle = slashIdx === -1 ? after : after.slice(0, slashIdx)
    const rest = slashIdx === -1 ? '' : after.slice(slashIdx)
    return { locale, base, handle, rest }
  }
  return null
}

/**
 * P11: resolve a product handle-change 301. If `pathname` is a product URL whose
 * handle has a recorded new handle, return the rewritten product URL; else null.
 *
 *   /et/toode/old-handle            -> /et/toode/new-handle
 *   /et/toode/old-handle/whatever   -> /et/toode/new-handle/whatever
 *   /et/toode/unchanged             -> null
 */
export function productHandleRedirectPath(
  pathname: string,
  locales: readonly string[],
  productPrefix: string,
  map: Record<string, string>,
): string | null {
  const m = matchProductPrefix(pathname, locales, productPrefix)
  if (!m) return null
  const target = map[m.handle]
  if (!target) return null
  return `${m.base}${target}${m.rest}`
}
