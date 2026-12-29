import Link from "@/components/SafeLink"
import NavCartButton from "@/components/NavCartButton"
import SearchBar from "@/components/SearchBar"
import MegaMenu from "@/components/MegaMenu"
import MobileSearchToggle from "@/components/MobileSearchToggle"
import HeaderNavLinks from "@/components/HeaderNavLinks"
import LocaleSwitcher from "@/components/LocaleSwitcher"
import { getMenuSlice } from "@/lib/menu-data"
import { getTranslations, t } from "@/lib/i18n"
import { dealsVisible } from "@/lib/deals"

// Nav labels pulled from messages/{locale}.json nav.* — `matchPrefix` is used
// client-side to highlight the active link.
// `showDeals` = "Pakkumised" nähtav AINULT kui ≥ DEALS_MIN_VISIBLE päris-allahindlust
// (Tarmo 2026-12-29, lib/deals.ts SSoT) — muidu peidetud, ilmub ise tagasi.
const getNavLinks = (locale: string, labels: ReturnType<typeof getTranslations>, showDeals: boolean) => [
  { label: t(labels, "nav.starterKits"), href: `/${locale}/alustajale`, highlight: true, matchPrefix: `/${locale}/alustajale` },
  { label: t(labels, "nav.b2b"), href: `/${locale}/arikliendile`, matchPrefix: `/${locale}/arikliendile` },
  ...(showDeals ? [{ label: t(labels, "nav.deals"), href: `/${locale}/otsing?sort=deals`, matchPrefix: "" }] : []),
]

export default async function VevorHeader({ locale = "en" }: { locale?: string }) {
  const labels = getTranslations(locale as "et" | "en")
  const showDeals = await dealsVisible()
  const NAV_LINKS = getNavLinks(locale, labels, showDeals)
  // Compute menu slice server-side — only L1 + L2 (~30KB) goes to the client.
  // L3+ is fetched lazily by MegaMenu via /api/category-children.
  const menuData = getMenuSlice()

  return (
    <header className="sticky top-0 z-30" style={{ background: "linear-gradient(135deg, #1a1a2e 0%, #12121f 60%, #1a1a2e 100%)" }}>
      {/* === Row 1: Logo + Search + Actions === */}
      <div className="max-w-[1440px] mx-auto flex items-center px-4 md:px-8 gap-3 md:gap-6 h-[56px] md:h-[68px]">
        {/* Logo */}
        <Link href={`/${locale}`} className="shrink-0 flex items-center" aria-label="XLmarket — avalehele">
          <img src="/logos/xlmarket-wordmark-dark.svg" alt="XLmarket" className="h-[26px] md:h-[34px] w-auto" />
        </Link>

        {/* Spacer left */}
        <div className="flex-1" />

        {/* Search bar — desktop, centered. AI is in the SearchBar itself. */}
        <div className="hidden md:flex items-center w-full max-w-[600px]">
          <div className="flex-1">
            <SearchBar locale={locale} variant="dark" />
          </div>
        </div>

        {/* Spacer right */}
        <div className="flex-1" />

        {/* Right side actions */}
        <div className="flex items-center gap-1 md:gap-3 shrink-0">
          <div className="hidden md:block">
            <LocaleSwitcher locale={locale} variant="dark" />
          </div>
          <div className="md:hidden">
            <MobileSearchToggle locale={locale} />
          </div>
          <NavCartButton variant="dark" />
        </div>
      </div>

      {/* === Row 2: Menu + Nav links — desktop only === */}
      <div className="hidden md:block border-t border-white/10">
        <div className="max-w-[1440px] mx-auto flex items-center px-8 h-[48px] gap-1">
          <MegaMenu locale={locale} variant="dark" menuData={menuData} />
          <HeaderNavLinks links={NAV_LINKS} />
        </div>
      </div>

      {/* === Mobile: hamburger row === */}
      <div className="md:hidden border-t border-white/10">
        <div className="flex items-center px-4 h-[44px]">
          <MegaMenu locale={locale} variant="dark" menuData={menuData} />
        </div>
      </div>
    </header>
  )
}
