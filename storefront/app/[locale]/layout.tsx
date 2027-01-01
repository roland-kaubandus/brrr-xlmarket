import { notFound } from "next/navigation"
import type { Metadata } from "next"
import { isValidLocale, getTranslations, localePath, locales } from "@/lib/i18n"
import type { Locale } from "@/lib/i18n"
import { pageAlternates } from "@/lib/seo-meta"
import { intlLocale } from "@/lib/medusa"
import CookieConsent from "@/components/CookieConsent"
import CartSlideOver from "@/components/CartSlideOver"
import MetaPixel from "@/components/MetaPixel"
import UmamiAnalytics from "@/components/UmamiAnalytics"
import GoogleAnalytics from "@/components/GoogleAnalytics"
import SetHtmlLang from "@/components/SetHtmlLang"
import MuujaWidget from "@/components/MuujaWidget"
import VevorHeader from "@/components/VevorHeader"
import VevorFooter from "@/components/VevorFooter"
import NewsletterBand from "@/components/NewsletterBand"
import NewsletterHeaderBar from "@/components/NewsletterHeaderBar"
import { CompareProvider } from "@/components/CompareContext"
import CompareBar from "@/components/CompareBar"

type Props = {
  children: React.ReactNode
  params: Promise<{ locale: string }>
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params
  if (!isValidLocale(locale)) return {}
  const t = getTranslations(locale)
  return {
    title: {
      default: t.meta.title,
      template: "%s | XLmarket",
    },
    description: t.meta.description,
    openGraph: {
      title: t.meta.ogTitle,
      description: t.meta.ogDescription,
      // HARD #14: og:locale keele-teadlik (et_EE/en_IE) intl-profiilist, mitte kõva "en_US".
      locale: intlLocale(locale).replace("-", "_"),
      type: "website",
      siteName: "XLmarket",
      url: "https://xlmarket.ee",
      images: [{ url: "https://xlmarket.ee/og-image.png", width: 1200, height: 630, alt: "XLmarket" }],
    },
    alternates: pageAlternates(locale, ""),
    metadataBase: new URL("https://xlmarket.ee"),
    icons: { icon: "/favicon.svg" },
    verification: {
      google: "7CAn8vXu2SXJONPYZqctcHXWLFfRulKeyXy5",
    },
  }
}

export function generateStaticParams() {
  return locales.map((locale) => ({ locale })) // locale-list SSoT (HARD #14)
}

export default async function LocaleLayout({ children, params }: Props) {
  const { locale } = await params
  if (!isValidLocale(locale)) notFound()

  return (
    <CompareProvider>
      <SetHtmlLang locale={locale} />

      <NewsletterHeaderBar locale={locale} />
      <VevorHeader locale={locale} />

      <main className="flex-1 bg-white">{children}</main>

      <NewsletterBand locale={locale} />
      <VevorFooter locale={locale} />

      <CartSlideOver locale={locale} />
      <CompareBar />
      <CookieConsent locale={locale} />
      {/* MuujaWidget disabled — not smart enough yet, re-enable when AI search works */}
      <MetaPixel />
      <UmamiAnalytics />
      <GoogleAnalytics />
    </CompareProvider>
  )
}
