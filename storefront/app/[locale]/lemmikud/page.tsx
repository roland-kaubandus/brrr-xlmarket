import type { Metadata } from "next"
import WishlistPage from "@/components/WishlistPage"
import { getTranslations, t, isValidLocale, defaultLocale } from "@/lib/i18n"
import { pageAlternates } from "@/lib/seo-meta"

// S2+S3+S4: oli staatiline ET-title ilma desc'ita + topelt-saba. Nüüd locale-teadlik
// dict'ist (title + desc) + hreflang/canonical.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = (await params).locale
  const dict = getTranslations(isValidLocale(locale) ? locale : defaultLocale)
  return {
    title: t(dict, "meta.wishlistTitle"),
    description: t(dict, "meta.wishlistDesc"),
    alternates: pageAlternates(locale, "lemmikud"),
  }
}

export default function Page() {
  return <WishlistPage />
}
