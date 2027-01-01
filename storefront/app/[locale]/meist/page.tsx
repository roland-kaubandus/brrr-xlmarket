import type { Metadata } from "next"
import Link from "@/components/SafeLink"
import { CmsMarkdown } from "@/components/CmsMarkdown"
import { CompanyInfoBlock } from "@/components/CompanyInfoBlock"
import { getPlainPage, getGlobalCms, type GlobalContent } from "@/lib/cms"
import fallback from "@/lib/cms-fallback/about.json"
import globalFallback from "@/lib/cms-fallback/global.json"
import { getTranslations, t, isValidLocale, defaultLocale } from "@/lib/i18n"
import { pageAlternates } from "@/lib/seo-meta"

// S2+S3+S4: locale-teadlik meta dict'ist; title ILMA "— XLmarket" sabata (layout
// template "%s | XLmarket" lisab → väldib topelt-saba); hreflang/canonical lisatud.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = (await params).locale
  const dict = getTranslations(isValidLocale(locale) ? locale : defaultLocale)
  return {
    title: t(dict, "meta.aboutTitle"),
    description: t(dict, "meta.aboutDesc"),
    alternates: pageAlternates(locale, "meist"),
  }
}

export default async function AboutPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = (await params).locale
  const dict = getTranslations(isValidLocale(locale) ? locale : defaultLocale)
  const [page, global] = await Promise.all([
    getPlainPage("about", locale).then((p) => p ?? (fallback as unknown as typeof fallback)),
    getGlobalCms(locale).then((g) => g ?? (globalFallback as GlobalContent)),
  ])

  return (
    <div className="max-w-[1280px] mx-auto px-[16px] sm:px-[24px] py-[32px] sm:py-[48px]">
      <nav className="text-[12px] font-[family-name:var(--font-dm-sans)] text-[#999999] mb-[32px]" aria-label="Breadcrumb">
        <Link href={`/${locale}`} className="hover:text-[#0b7d79] transition-colors">{t(dict, "j43.site.breadcrumbHome")}</Link>
        <span className="mx-[8px] text-[#E8E8E8]">/</span>
        <span className="text-[#777777]">{page.title}</span>
      </nav>

      <h1 className="text-[28px] sm:text-[32px] font-[700] font-[family-name:var(--font-dm-sans)] text-[#1a1a2e] mb-[32px]">
        {page.title}
      </h1>

      <CmsMarkdown body={page.body_md} />
      <CompanyInfoBlock g={global} locale={locale} />
    </div>
  )
}
