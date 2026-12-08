import NewsletterSignup from "./NewsletterSignup"

// Täislaiuses uudiskirja-riba JALUSE KOHAL (Tarmo 2026-12-08: endine madala-kontrastiga jaluse-vorm
// asendatud). Hele/türkiis taust, selge pealkiri, WCAG AA kontrast. SSoT-vorm (NewsletterSignup)
// variant="band", source="footer". Server-komponent (vorm ise on klient).
export default function NewsletterBand({ locale = "et" }: { locale?: string }) {
  const et = locale === "et"
  return (
    <section
      aria-label={et ? "Uudiskirjaga liitumine" : "Newsletter signup"}
      className="w-full bg-gradient-to-br from-[#e6fbf8] to-[#ccfbf1] border-y border-[#0f766e]/15"
    >
      <div className="mx-auto max-w-[1280px] px-4 py-8 sm:py-10 flex flex-col md:flex-row md:items-center md:justify-between gap-6">
        <div className="max-w-xl">
          <h2 className="text-[20px] sm:text-[24px] font-bold text-[#0f172a] tracking-tight text-balance">
            {et ? "Saa parimad pakkumised esimesena" : "Get the best deals first"}
          </h2>
          <p className="mt-1.5 text-[14px] text-[#334155] leading-relaxed">
            {et
              ? "Liitu uudiskirjaga — soodustused, uued tooted ja nipid otse su postkasti. Loobu igal ajal."
              : "Join our newsletter — discounts, new products and tips straight to your inbox. Unsubscribe anytime."}
          </p>
        </div>
        <div className="w-full md:w-auto md:min-w-[380px]">
          <NewsletterSignup locale={locale} source="footer" variant="band" />
        </div>
      </div>
    </section>
  )
}
