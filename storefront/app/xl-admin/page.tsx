import Link from "next/link"
import { getTranslations, t } from "@/lib/i18n"
import { getAdminLocale } from "@/lib/admin-locale"

export default async function AdminIndex() {
  const dict = getTranslations(await getAdminLocale())
  // Medusa admin elab backend-domeenil (staging-api.xlmarket.ee), MITTE storefront-hostil.
  // Suhteline "/app" laheneks staging.xlmarket.ee peale (vale). Loe PUBLIC backend-URL
  // env-ist (sama MEDUSA_ADMIN_PUBLIC_URL, mis küpsetab admin-SPA backend-URL-i); prod default ohutu.
  const medusaAdminUrl =
    (process.env.MEDUSA_ADMIN_PUBLIC_URL || "https://xlmarket.ee").replace(/\/+$/, "") + "/app"
  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">{t(dict, "admin.dashboard.title")}</h1>
      <ul className="space-y-3">
        <li>
          <Link href="/xl-admin/taxonomy-health" className="text-[#0b7d79] hover:underline">
            → {t(dict, "admin.dashboard.taxonomyHealth")}
          </Link>
        </li>
        <li>
          <Link href="/xl-admin/categorization-queue" className="text-[#0b7d79] hover:underline">
            → {t(dict, "admin.dashboard.categorizationQueue")}
          </Link>
        </li>
      </ul>
      <p className="text-sm text-[#64748B] mt-8">
        {t(dict, "admin.dashboard.medusaNote")} <a href={medusaAdminUrl} target="_blank" rel="noopener noreferrer" className="text-[#0b7d79] hover:underline">{medusaAdminUrl}</a> {t(dict, "admin.dashboard.medusaNoteTail")}
      </p>
    </div>
  )
}
