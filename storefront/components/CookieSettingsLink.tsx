"use client"

import { OPEN_CONSENT_EVENT } from "@/lib/consent"

// Jaluse link, mis avab küpsiste-nõusoleku riba uuesti (Tarmo nõue: muudetav jalusest).
export default function CookieSettingsLink({ label }: { label: string }) {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(OPEN_CONSENT_EVENT))}
      data-testid="footer-cookie-settings"
      className="text-[#cbd5e1] hover:text-[#0ea5a0] transition-colors text-left"
    >
      {label}
    </button>
  )
}
