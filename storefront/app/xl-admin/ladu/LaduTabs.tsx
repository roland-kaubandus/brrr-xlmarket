/**
 * LaduTabs — jagatud tab-riba lao-vaadete vahel (RMA-järjekord ↔ oma laoseis ↔ ostutellimused).
 * Server-component (ainult lingid). active='queue'|'stock'|'purchase'.
 */
import Link from "next/link"
import { getTranslations, t, type Locale } from "@/lib/i18n"

type TabKey = "queue" | "stock" | "purchase" | "pick"

export default function LaduTabs({ locale, active }: { locale: Locale; active: TabKey }) {
  const dict = getTranslations(locale)
  const base = `/xl-admin/ladu`
  const tabs: { key: TabKey; href: string; label: string }[] = [
    { key: "queue", href: base, label: t(dict, "admin.ladu.tabQueue") },
    { key: "stock", href: `${base}/seis`, label: t(dict, "admin.ladu.tabStock") },
    { key: "purchase", href: `${base}/ostud`, label: t(dict, "admin.ladu.tabPurchase") },
    { key: "pick", href: `${base}/pakkimine`, label: t(dict, "admin.ladu.tabPick") },
  ]
  return (
    <div className="flex gap-1 border-b border-[#E2E8F0] mb-5">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          className={
            "px-4 py-2 text-sm font-medium -mb-px border-b-2 " +
            (active === tab.key
              ? "border-[#2563EB] text-[#2563EB]"
              : "border-transparent text-[#64748B] hover:text-[#1E293B]")
          }
        >
          {tab.label}
        </Link>
      ))}
    </div>
  )
}
