"use client"

import Link from "@/components/SafeLink"
import { usePathname } from "next/navigation"
import { translateLocalePath, type Locale } from "@/lib/i18n"
import { locales, localeLabel, LOCALE_ARIA } from "@/lib/locales"

function switchLocale(pathname: string, target: Locale) {
  return translateLocalePath(pathname, target)
}

// HARD #14: mapib üle `locales`-SSoT → uus keel (RU) ilmub lülisse 0 koodimuudatusega
// (silt `LOCALE_LABELS`-ist, aria `LOCALE_ARIA`-st). Ümardus-nurgad esimesel/viimasel.
export default function LocaleSwitcher({ locale, variant = "light" }: { locale: string; variant?: "light" | "dark" }) {
  const pathname = usePathname() || `/${locale}`
  const query = typeof window !== "undefined" ? window.location.search.replace(/^\?/, "") : ""
  const withQuery = (href: string) => (query ? `${href}?${query}` : href)

  const isDark = variant === "dark"
  const inactiveClass = isDark
    ? "text-white/50 hover:text-white"
    : "text-[#94A3B8] hover:text-[#1a1a2e]"
  const dividerClass = isDark ? "text-white/20" : "text-[#CBD5E1]"

  return (
    <div className="flex items-center gap-0 text-[11px] md:text-[13px] font-semibold tracking-wide">
      {locales.map((l, i) => {
        const active = locale === l
        const rounded = i === 0 ? "rounded-l" : i === locales.length - 1 ? "rounded-r" : ""
        return (
          <span key={l} className="flex items-center gap-0">
            {i > 0 && <span className={dividerClass}>|</span>}
            <Link
              href={withQuery(switchLocale(pathname, l))}
              className={`px-1.5 py-1 ${rounded} transition-colors ${active ? "text-[#0b7d79]" : inactiveClass}`}
              aria-current={active ? "page" : undefined}
              aria-label={`Switch to ${LOCALE_ARIA[l] || l}`}
            >
              {localeLabel(l)}
            </Link>
          </span>
        )
      })}
    </div>
  )
}
