/**
 * JsonLdWebsite — WebSite schema with SearchAction for sitelinks search box.
 * Spec F5.4. Render once on the site root (layout.tsx).
 */
import { locales, defaultLocale } from "@/lib/locales"

export default function JsonLdWebsite() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "XLmarket",
    url: "https://xlmarket.ee",
    inLanguage: [...locales], // locale-list SSoT (HARD #14) — uus keel lisandub ise
    potentialAction: {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: `https://xlmarket.ee/${defaultLocale}/otsing?q={search_term_string}`,
      },
      "query-input": "required name=search_term_string",
    },
  }

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
    />
  )
}
