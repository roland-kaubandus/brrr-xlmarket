import NewsletterSignup from "./NewsletterSignup"
import { getTranslations, t, isValidLocale, defaultLocale } from "@/lib/i18n"

// Täislaiuses uudiskirja-riba JALUSE KOHAL (Tarmo 2026-12-08: endine madala-kontrastiga jaluse-vorm
// asendatud). Hele/türkiis taust, selge pealkiri, WCAG AA kontrast. SSoT-vorm (NewsletterSignup)
// variant="band", source="footer". Server-komponent (vorm ise on klient).
export default function NewsletterBand({ locale = "et" }: { locale?: string }) {
  const dict = getTranslations(isValidLocale(locale) ? locale : defaultLocale)
  return (
    <section
      aria-label={t(dict, "j43.site.nlBandAria")}
      className="w-full bg-gradient-to-br from-[#e6fbf8] to-[#ccfbf1] border-y border-[#0f766e]/15"
    >
      <div className="mx-auto max-w-[1280px] px-4 py-8 sm:py-10 flex flex-col md:flex-row md:items-center md:justify-between gap-6">
        <div className="max-w-xl">
          <h2 className="text-[20px] sm:text-[24px] font-bold text-[#0f172a] tracking-tight text-balance">
            {t(dict, "j43.site.nlBandHeading")}
          </h2>
          <p className="mt-1.5 text-[14px] text-[#334155] leading-relaxed">
            {t(dict, "j43.site.nlBandBody")}
          </p>
        </div>
        <div className="w-full md:w-auto md:min-w-[380px]">
          <NewsletterSignup locale={locale} source="footer" variant="band" />
        </div>
      </div>
    </section>
  )
}
