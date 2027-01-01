import { activeSite } from "@/lib/site-profile"

export default function JsonLdOrganization() {
  // HARD RULE #14 (riik ≠ keel): juriidilise isiku nimi/e-post/domeen AKTIIVSE SITE profiilist
  // (config/sites/*.json company-plokk), MITTE kõvakodeeritud EE. Uus riik = uus profiil.
  const c = activeSite().company
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "XLmarket",
    legalName: c.name,
    url: c.domain ? `https://${c.domain}` : "https://xlmarket.ee",
    email: c.email,
    sameAs: [],
  }

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
    />
  )
}
