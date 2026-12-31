import type { Metadata } from "next"
import { getTranslations, t, isValidLocale, defaultLocale } from "@/lib/i18n"
import { pageAlternates } from "@/lib/seo-meta"
import Link from "@/components/SafeLink"
import { CmsMarkdown } from "@/components/CmsMarkdown"
import { getLegalPage } from "@/lib/cms"
import fallback from "@/lib/cms-fallback/legal-privacy.json"

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = (await params).locale
  const page = (await getLegalPage("privacy", locale)) ?? (fallback as unknown as typeof fallback)
  const dict = getTranslations(isValidLocale(locale) ? locale : defaultLocale)
  // S2: title ILMA "— XLmarket" (layout template lisab " | XLmarket" → väldi topelt-saba). S4: hreflang/canonical.
  return { title: page.title, description: t(dict, "legalPage.privacyDesc"), alternates: pageAlternates(locale, "privaatsus") }
}

export default async function PrivacyPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = (await params).locale
  const page = (await getLegalPage("privacy", locale)) ?? (fallback as unknown as typeof fallback)
  const dict = getTranslations(isValidLocale(locale) ? locale : defaultLocale)

  return (
    <div className="max-w-[1280px] mx-auto px-[16px] sm:px-[24px] py-[32px] sm:py-[48px]">
      <nav className="text-[12px] font-[family-name:var(--font-dm-sans)] text-[#999999] mb-[32px]" aria-label="Breadcrumb">
        <Link href={`/${locale}`} className="hover:text-[#0b7d79] transition-colors">{locale === "et" ? "Avaleht" : "Home"}</Link>
        <span className="mx-[8px] text-[#E8E8E8]">/</span>
        <span className="text-[#777777]">{page.title}</span>
      </nav>

      <h1 className="text-[28px] sm:text-[32px] font-[700] font-[family-name:var(--font-dm-sans)] text-[#1a1a2e] mb-[8px]">
        {page.title}
      </h1>
      <p className="text-[13px] text-[#64748B] mb-[32px] font-[family-name:var(--font-dm-sans)]">
        {t(dict, "legalPage.effectiveFrom")}: {page.effective_date}
      </p>

      <CmsMarkdown body={page.body_md} />
    </div>
  )
}
