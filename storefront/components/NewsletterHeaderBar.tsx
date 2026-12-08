"use client"

import { useEffect, useState } from "react"
import NewsletterSignup, { NEWSLETTER_ENABLED } from "./NewsletterSignup"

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
  const et = locale === "et"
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
      <div className="mx-auto max-w-[1280px] px-3 sm:px-4 py-1.5 flex items-center gap-3">
        <p className="hidden sm:block flex-1 text-[13px] font-medium leading-tight">
          {et
            ? "Liitu uudiskirjaga — parimad pakkumised esimesena"
            : "Join our newsletter — the best deals first"}
        </p>
        <p className="sm:hidden flex-1 text-[12px] font-medium leading-tight">
          {et ? "Parimad pakkumised esimesena" : "Best deals first"}
        </p>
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
          aria-label={et ? "Sulge uudiskirja riba" : "Close newsletter bar"}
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
