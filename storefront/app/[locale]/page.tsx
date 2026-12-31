import type { Metadata } from "next"
import HomepageShell from "@/components/HomepageShell"
import { getHomepageL1Nodes } from "@/lib/menu-data"
import { getHomepageCms, type HomepageContent } from "@/lib/cms"
import homepageFallback from "@/lib/cms-fallback/homepage.json"
import { getHomepageSettings } from "@/lib/homepage-settings"
import { getBrands } from "@/lib/brands"

export const revalidate = 3600

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params
  return {
    // S2: bränd juhib pealkirja → `absolute`, et layout template EI lisaks " | XLmarket"
    //     (muidu "XLmarket … | XLmarket" = topelt-bränd). (Keele-teadlikkus = 4.3.)
    title: { absolute: "XLmarket — Professional Tools, Half the Price" },
    description: "Over 16,000 products: tools, equipment, kitchen, automotive. Affordable prices, 2-year legal right of claim, delivery across Estonia.",
    alternates: {
      canonical: `https://xlmarket.ee/${locale}`,
      languages: {
        et: "https://xlmarket.ee/et",
        en: "https://xlmarket.ee/en",
      },
    },
  }
}

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  // Compute L1 data server-side — only ~30KB of category nodes go to the client
  // instead of the full 1.5MB category-tree.generated.json (PERF-C1).
  // Avalehe-seaded DB-st (xl_setting, SSoT): kategooria-overrides + slaidri pin/exclude.
  // Üks kutse teenuskontoga; tõrke korral tühi fallback (sama kui vana faili-puudu käitumine).
  const settings = await getHomepageSettings()
  const l1Nodes = getHomepageL1Nodes(settings.overrides)
  // CMS content: live Medusa → fallback JSON (ships in bundle as safety net)
  const cms: HomepageContent = (await getHomepageCms(locale)) ?? (homepageFallback as unknown as HomepageContent)
  // Brändi-carousel config (cms/brands.yaml).
  const brands = await getBrands()
  return (
    <HomepageShell
      locale={locale}
      l1Nodes={l1Nodes}
      slides={cms.slides}
      promos={cms.promos}
      navShortNames={cms.nav_short_names}
      sliderPins={settings.sliderPins}
      sliderExcludes={settings.sliderExcludes}
      brands={brands}
    />
  )
}
