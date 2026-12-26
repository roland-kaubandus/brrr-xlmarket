"use client"

import { useState, useEffect } from "react"
import Link from "@/components/SafeLink"
import { readConsent, writeConsent, OPEN_CONSENT_EVENT } from "@/lib/consent"

// Küpsiste-nõusoleku riba — granulaarsed kategooriad + Consent Mode v2 (lib/consent.ts SSoT).
// Keeldu = sama lihtne kui nõustu (võrdne nupp). Avatav uuesti jaluse "Küpsiste seaded"
// lingist (OPEN_CONSENT_EVENT). HARD RULE #6: ohutu vaikimisi (kõik keelatud kuni valikuni).
export default function CookieConsent({ locale = "en" }: { locale?: string }) {
  const [visible, setVisible] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [analytics, setAnalytics] = useState(false)
  const [marketing, setMarketing] = useState(false)
  const [t, setT] = useState<any>(null)

  useEffect(() => {
    // Näita riba, kui kasutaja pole veel otsustanud.
    if (!readConsent()) setVisible(true)
    import(`@/messages/${locale}.json`).then((m) => setT(m.default?.cookie || m.cookie)).catch(() => {})
  }, [locale])

  // Jaluse "Küpsiste seaded" → ava riba uuesti + lae praegused valikud.
  useEffect(() => {
    const open = () => {
      const c = readConsent()
      setAnalytics(c?.analytics ?? false)
      setMarketing(c?.marketing ?? false)
      setShowSettings(true)
      setVisible(true)
    }
    window.addEventListener(OPEN_CONSENT_EVENT, open)
    return () => window.removeEventListener(OPEN_CONSENT_EVENT, open)
  }, [])

  useEffect(() => {
    if (typeof document === "undefined") return
    if (visible) document.documentElement.setAttribute("data-cookie-banner", "visible")
    else document.documentElement.removeAttribute("data-cookie-banner")
    return () => document.documentElement.removeAttribute("data-cookie-banner")
  }, [visible])

  function finish(a: boolean, m: boolean) {
    writeConsent({ analytics: a, marketing: m })
    setVisible(false)
    setShowSettings(false)
  }
  const acceptAll = () => finish(true, true)
  const rejectAll = () => finish(false, false)
  const saveChoices = () => finish(analytics, marketing)

  if (!visible || !t) return null

  const base =
    "px-[16px] py-[9px] text-[13px] font-[family-name:var(--font-dm-sans)] transition-colors text-center"

  return (
    <div
      className="fixed bottom-0 left-0 right-0 z-[60] bg-white border-t border-[#E8E8E8]"
      style={{ boxShadow: "0 -4px 20px rgba(0,0,0,0.08)" }}
      role="dialog"
      aria-label={t.settingsTitle || t.message}
      data-testid="cookie-consent"
    >
      <div className="max-w-[1280px] mx-auto px-[16px] sm:px-[24px] py-[14px]">
        <div className="flex flex-col lg:flex-row lg:items-center gap-[12px]">
          <div className="flex-1 text-[13px] font-[family-name:var(--font-dm-sans)] text-[#555555]">
            <p>
              {t.message}{" "}
              <Link href={`/${locale}/kupsised`} className="text-[#E8650A] hover:text-[#CF5A08] underline underline-offset-2">
                {t.readMore}
              </Link>
            </p>
          </div>
          <div className="flex flex-wrap gap-[8px] shrink-0">
            {/* Keeldu — võrdne prominents nõustumisega (Tarmo nõue) */}
            <button type="button" onClick={rejectAll} data-testid="cookie-reject" className={base + " border border-[#E8E8E8] text-[#555555] hover:border-[#0ea5a0] hover:text-[#0b7d79] font-[600]"}>
              {t.reject}
            </button>
            {/* Seaded — ava kategooria-lülitid */}
            <button type="button" onClick={() => setShowSettings((s) => !s)} data-testid="cookie-settings-toggle" aria-expanded={showSettings} className={base + " border border-[#E8E8E8] text-[#555555] hover:border-[#0ea5a0] hover:text-[#0b7d79] font-[500]"}>
              {t.settings}
            </button>
            {/* Nõustu kõigiga */}
            <button type="button" onClick={acceptAll} data-testid="cookie-accept-all" className={base + " bg-[#E8650A] text-white hover:bg-[#CF5A08] font-[600]"}>
              {t.acceptAll}
            </button>
          </div>
        </div>

        {showSettings && (
          <div className="mt-[14px] pt-[14px] border-t border-[#F0F0F0] flex flex-col gap-[10px]" data-testid="cookie-settings-panel">
            <Category label={t.necessaryLabel} desc={t.necessaryDesc} checked disabled onChange={() => {}} />
            <Category label={t.analyticsLabel} desc={t.analyticsDesc} checked={analytics} onChange={setAnalytics} testid="cookie-cat-analytics" />
            <Category label={t.marketingLabel} desc={t.marketingDesc} checked={marketing} onChange={setMarketing} testid="cookie-cat-marketing" />
            <div className="flex justify-end">
              <button type="button" onClick={saveChoices} data-testid="cookie-save" className={base + " bg-[#0ea5a0] text-white hover:bg-[#0b7d79] font-[600]"}>
                {t.save}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function Category({ label, desc, checked, disabled, onChange, testid }: { label: string; desc: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; testid?: string }) {
  return (
    <label className={"flex items-start gap-[10px] " + (disabled ? "opacity-70" : "cursor-pointer")}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        data-testid={testid}
        className="mt-[2px] h-[16px] w-[16px] accent-[#0ea5a0] shrink-0"
      />
      <span className="text-[12.5px] font-[family-name:var(--font-dm-sans)]">
        <span className="font-[600] text-[#333]">{label}</span>
        {desc && <span className="block text-[#777] leading-snug">{desc}</span>}
      </span>
    </label>
  )
}
