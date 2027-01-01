import Link from "@/components/SafeLink"
import CategoryTreeMenu from "@/components/CategoryTreeMenu"
import CookieSettingsLink from "@/components/CookieSettingsLink"
import { getGlobalCms, type GlobalContent } from "@/lib/cms"
import globalFallback from "@/lib/cms-fallback/global.json"
import { dealsVisible } from "@/lib/deals"
import { getTranslations, t, isValidLocale, defaultLocale } from "@/lib/i18n"

export default async function VevorFooter({ locale = "en" }: { locale?: string }) {
  const g: GlobalContent = (await getGlobalCms(locale)) ?? (globalFallback as GlobalContent)
  const dict = getTranslations(isValidLocale(locale) ? locale : defaultLocale)
  const showDeals = await dealsVisible()
  return (
    <footer className="mt-20 bg-[#1a1a2e] text-[#CBD5E1]" style={{ padding: "64px 0 32px" }}>
      <div className="max-w-[1320px] mx-auto px-6">
        {/* Top grid */}
        {/* Uudiskirja-vorm on nüüd täislaiuses ribas jaluse KOHAL (NewsletterBand) — Tarmo 2026-12-08:
            endine madala-kontrastiga jaluse-veerg eemaldatud. Grid 5 → 4 veergu. */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr] gap-10 mb-12">
          {/* Brand */}
          <div>
            <Link href={`/${locale}`} className="inline-block mb-4" aria-label="XLmarket — avalehele">
              <img src="/logos/xlmarket-wordmark-dark.svg" alt="XLmarket" className="h-[30px] w-auto" />
            </Link>
            <p className="text-[14px] text-[#94A3B8] leading-relaxed max-w-[260px]">
              {/* BUG 9 (Tarmo 2026-12-30): "pood üle Euroopa" = lubadus ≠ tegelikkus (oleme Eesti pood,
                  tarnime Eestisse). → Eesti-keskne sõnastus. */}
              {t(dict, "j43.site.footerTagline")}
            </p>
          </div>

          {/* Shop */}
          <div>
            <h4 className="text-[12px] font-bold text-white uppercase tracking-[1.5px] mb-4">
              {t(dict, "j43.site.footerShop")}
            </h4>
            <ul className="flex flex-col gap-2.5">
              <li><Link href={`/${locale}/kategooriad`} className="text-[14px] text-[#cbd5e1] hover:text-[#0ea5a0] transition-colors">{t(dict, "j43.site.footerAllCategories")}</Link></li>
              <li><CategoryTreeMenu locale={locale} placement="up" triggerClassName="flex items-center gap-1.5 text-[14px] text-[#cbd5e1] hover:text-[#0ea5a0] transition-colors" /></li>
              <li><Link href={`/${locale}/otsing?sort=newest`} className="text-[14px] text-[#cbd5e1] hover:text-[#0ea5a0] transition-colors">{t(dict, "j43.site.footerNewArrivals")}</Link></li>
              <li><Link href={`/${locale}/otsing?sort=best`} className="text-[14px] text-[#cbd5e1] hover:text-[#0ea5a0] transition-colors">{t(dict, "j43.site.footerBestSellers")}</Link></li>
              {showDeals && <li><Link href={`/${locale}/otsing?sort=deals`} className="text-[14px] text-[#cbd5e1] hover:text-[#0ea5a0] transition-colors">{t(dict, "j43.site.footerDeals")}</Link></li>}
            </ul>
          </div>

          {/* Support */}
          <div>
            <h4 className="text-[12px] font-bold text-white uppercase tracking-[1.5px] mb-4">
              {t(dict, "j43.site.footerSupport")}
            </h4>
            <ul className="flex flex-col gap-2.5">
              <li><Link href={`/${locale}/kontakt`} className="text-[14px] text-[#cbd5e1] hover:text-[#0ea5a0] transition-colors">{t(dict, "j43.site.footerContactUs")}</Link></li>
              <li><Link href={`/${locale}/tarne`} className="text-[14px] text-[#cbd5e1] hover:text-[#0ea5a0] transition-colors">{t(dict, "j43.site.footerShippingInfo")}</Link></li>
              <li><Link href={`/${locale}/tagastamine`} className="text-[14px] text-[#cbd5e1] hover:text-[#0ea5a0] transition-colors">{t(dict, "j43.site.footerReturns")}</Link></li>
              <li><Link href={`/${locale}/kontakt`} className="text-[14px] text-[#cbd5e1] hover:text-[#0ea5a0] transition-colors">{t(dict, "j43.site.footerFaq")}</Link></li>
            </ul>
          </div>

          {/* Company */}
          <div>
            <h4 className="text-[12px] font-bold text-white uppercase tracking-[1.5px] mb-4">
              {t(dict, "j43.site.footerCompany")}
            </h4>
            <ul className="flex flex-col gap-2.5">
              <li><Link href={`/${locale}/meist`} className="text-[14px] text-[#cbd5e1] hover:text-[#0ea5a0] transition-colors">{t(dict, "j43.site.footerAboutUs")}</Link></li>
            </ul>
          </div>

        </div>

        {/* Ettevõtte legaalandmed — SSoT (CMS global), samad andmed mis Meist/kontakt */}
        <div className="border-t border-white/[.06] pt-6 mb-4 text-[12px] text-[#94A3B8] leading-relaxed">
          <span className="text-[#CBD5E1]">{g.company_name}</span>
          {g.reg_number && <> · {t(dict, "j43.site.footerRegNo")} {g.reg_number}</>}
          {g.vat_number && <> · {t(dict, "j43.site.footerVat")} {g.vat_number}</>}
          {g.address && <> · {g.address}</>}
          {g.phone && <> · <a href={`tel:${g.phone.replace(/\s/g, "")}`} className="hover:text-[#0ea5a0] transition-colors">{g.phone}</a></>}
          {g.email_info && <> · <a href={`mailto:${g.email_info}`} className="hover:text-[#0ea5a0] transition-colors">{g.email_info}</a></>}
        </div>

        {/* Bottom bar */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 text-[12px] text-[#94A3B8]">
          <span>© 2026 {g.company_name}{t(dict, "j43.site.footerCopyrightSuffix")}</span>
          <div className="flex gap-5">
            <Link href={`/${locale}/privaatsus`} className="text-[#cbd5e1] hover:text-[#0ea5a0] transition-colors">{t(dict, "j43.site.footerPrivacy")}</Link>
            <Link href={`/${locale}/tingimused`} className="text-[#cbd5e1] hover:text-[#0ea5a0] transition-colors">{t(dict, "j43.site.footerTerms")}</Link>
            <Link href={`/${locale}/kupsised`} className="text-[#cbd5e1] hover:text-[#0ea5a0] transition-colors">{t(dict, "j43.site.footerCookies")}</Link>
            <CookieSettingsLink label={t(dict, "j43.site.footerCookieSettings")} />
          </div>
        </div>
      </div>
    </footer>
  )
}
