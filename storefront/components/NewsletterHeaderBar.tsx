"use client"

import { useEffect, useState } from "react"
import { usePathname } from "next/navigation"
import NewsletterSignup, { NEWSLETTER_ENABLED } from "./NewsletterSignup"
import { getTranslations, t, isValidLocale, defaultLocale } from "@/lib/i18n"

// Õhuke uudiskirja-riba lehe KÕIGE ÜLEMISES servas (päise kohal). SSoT-vorm (NewsletterSignup)
// variant="header-bar", source="header". × sulgeb; ei näidata enam, kui suletud VÕI liitunud
// (localStorage, try/catch — privaatrežiim/blokeering ei tohi lehte lõhkuda). Mobiilis kompaktne.
// Tarmo 2026-12-08. Vt [[uudiskiri-nousolek-plaan]].

const DISMISS_KEY = "xl_nl_header_dismissed"
const SUBSCRIBED_KEY = "xl_nl_subscribed"

function lsGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}
function lsSet(key: string, val: string): void {
  try {
    window.localStorage.setItem(key, val)
  } catch {
    /* privaatrežiim / blokeeritud — ignoreeri */
  }
}

export default function NewsletterHeaderBar({ locale = "et" }: { locale?: string }) {
  const dict = getTranslations(isValidLocale(locale) ? locale : defaultLocale)
  // Toote-lehel (PDP) kompaktsem: õhem riba + lühisõnum ka desktopil (ostu-fookus).
  // Tarmo 2027-01-01 (fix #1). Peida-pärast-sulgemist loogika jääb muutumatuks.
  const pathname = usePathname()
  const compact = /\/toode\//.test(pathname || "")
  // SSR + hüdratsioon: alusta peidetult (localStorage pole serveris) → väldib hydration-mismatchi.
  // useEffect otsustab nähtavuse kliendis.
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!NEWSLETTER_ENABLED) return
    if (lsGet(DISMISS_KEY) === "1") return
    if (lsGet(SUBSCRIBED_KEY) === "1") return
    setVisible(true)
  }, [])

  if (!NEWSLETTER_ENABLED || !visible) return null

  function dismiss() {
    lsSet(DISMISS_KEY, "1")
    setVisible(false)
  }

  return (
    <div className="w-full bg-[#0f766e] text-white">
      <div className={"mx-auto max-w-[1280px] px-3 sm:px-4 flex items-center gap-3 " + (compact ? "py-1" : "py-1.5")}>
        {compact ? (
          <p className="flex-1 text-[12px] font-medium leading-tight truncate">
            {t(dict, "j43.site.nlHeaderMsgShort")}
          </p>
        ) : (
          <>
            <p className="hidden sm:block flex-1 text-[13px] font-medium leading-tight">
              {t(dict, "j43.site.nlHeaderMsg")}
            </p>
            <p className="sm:hidden flex-1 text-[12px] font-medium leading-tight">
              {t(dict, "j43.site.nlHeaderMsgShort")}
            </p>
          </>
        )}
        <NewsletterSignup
          locale={locale}
          source="header"
          variant="header-bar"
          onDone={() => {
            lsSet(SUBSCRIBED_KEY, "1")
            // Kuva "Aitäh!" korraks, siis peida riba.
            window.setTimeout(() => setVisible(false), 3000)
          }}
        />
        <button
          type="button"
          onClick={dismiss}
          aria-label={t(dict, "j43.site.nlHeaderClose")}
          className="shrink-0 rounded p-1 text-white/80 hover:text-white hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-white transition"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </div>
  )
}
