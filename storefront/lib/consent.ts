// Küpsiste-nõusoleku SSoT (kliendipoolne). ÜKS loe/kirjuta-API kõigile jälgijatele
// (GA4, Meta Pixel, PostHog) + Google Consent Mode v2 signaalid. HARD RULE #6: ohutu
// vaikimisi (kõik keelatud kuni nõusolekuni), nähtav + tagasivõetav. HARD RULE #14:
// locale-sõltumatu (silte loeb UI messages/*.json-ist, mitte siit).

export type ConsentCategory = "necessary" | "analytics" | "marketing"

export type ConsentState = {
  necessary: true // alati — e-pood ei toimi ilma
  analytics: boolean // GA4 + PostHog (statistika, sessioonid)
  marketing: boolean // Meta Pixel (remarketing, konversioonid)
  ts: number
}

// Reused võti (migreerib vana string-vormingu "all"/"necessary" automaatselt).
const CONSENT_KEY = "xlmarket_cookie_consent"
// Sündmus: jälgijad reageerivad nõusoleku-muutusele ILMA reloadita.
export const CONSENT_EVENT = "xlmarket-consent-changed"
// Sündmus: jaluse "Küpsiste seaded" link avab riba uuesti.
export const OPEN_CONSENT_EVENT = "xlmarket-open-consent"

const DENIED: ConsentState = { necessary: true, analytics: false, marketing: false, ts: 0 }

// Loe nõusolek. Tagastab null, kui kasutaja pole veel otsustanud (→ riba näidatakse).
export function readConsent(): ConsentState | null {
  if (typeof window === "undefined") return null
  let raw: string | null = null
  try {
    raw = localStorage.getItem(CONSENT_KEY)
  } catch {
    return null
  }
  if (!raw) return null
  // Vana binaarne vorming (enne granulaarseid kategooriaid): "all" | "necessary".
  if (raw === "all") return { necessary: true, analytics: true, marketing: true, ts: 0 }
  if (raw === "necessary") return { ...DENIED }
  try {
    const p = JSON.parse(raw)
    if (p && typeof p === "object") {
      return {
        necessary: true,
        analytics: p.analytics === true,
        marketing: p.marketing === true,
        ts: typeof p.ts === "number" ? p.ts : 0,
      }
    }
  } catch {
    // vigane väärtus → käsitle otsustamatuna (näita riba uuesti)
  }
  return null
}

// Kirjuta nõusolek, teavita jälgijaid, uuenda Consent Mode v2 signaalid.
export function writeConsent(partial: { analytics: boolean; marketing: boolean }): ConsentState {
  const state: ConsentState = {
    necessary: true,
    analytics: partial.analytics === true,
    marketing: partial.marketing === true,
    ts: Date.now(),
  }
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(CONSENT_KEY, JSON.stringify({ v: 2, ...state }))
    } catch {
      /* localStorage blokeeritud → jälgijad jäävad no-op'iks (ohutu vaikimisi) */
    }
    applyConsentMode(state)
    window.dispatchEvent(new Event(CONSENT_EVENT))
  }
  return state
}

export function hasConsent(category: ConsentCategory): boolean {
  if (category === "necessary") return true
  const c = readConsent()
  if (!c) return false
  return c[category] === true
}

// Mugavus-shortcut'id jälgijatele.
export function hasAnalyticsConsent(): boolean {
  return hasConsent("analytics")
}
export function hasMarketingConsent(): boolean {
  return hasConsent("marketing")
}

// Google Consent Mode v2 — kaardista kategooriad Google signaalideks ja push'i 'update'.
// gtag-stub (consent 'default' denied) laetakse ConsentMode-komponendis ENNE ühtki Google-taagi.
export function applyConsentMode(state: ConsentState): void {
  if (typeof window === "undefined") return
  const w = window as unknown as { gtag?: (...a: unknown[]) => void }
  if (typeof w.gtag !== "function") return
  w.gtag("consent", "update", {
    analytics_storage: state.analytics ? "granted" : "denied",
    ad_storage: state.marketing ? "granted" : "denied",
    ad_user_data: state.marketing ? "granted" : "denied",
    ad_personalization: state.marketing ? "granted" : "denied",
  })
}
