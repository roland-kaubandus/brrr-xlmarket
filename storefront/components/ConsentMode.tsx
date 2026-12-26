"use client"

import { useEffect } from "react"
import Script from "next/script"
import { readConsent, applyConsentMode } from "@/lib/consent"

// Google Consent Mode v2 vundament. Laeb gtag-stub'i + 'default: denied' KÕIGE ENNE
// (beforeInteractive) → iga Google-taag (GA4/Pixel ei puuduta seda, aga GA4 küll) näeb
// nõusoleku-olekut juba esimesel renderil. Ohutu vaikimisi = kõik keelatud (HARD RULE #6).
// Töötab ka ILMA GA_ID-ta — stub on kahjutu dataLayer.push, no-op kuni GA laetakse.
const DEFAULT_CONSENT = `
window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
window.gtag = window.gtag || gtag;
gtag('consent','default',{
  'ad_storage':'denied',
  'analytics_storage':'denied',
  'ad_user_data':'denied',
  'ad_personalization':'denied',
  'functionality_storage':'granted',
  'security_storage':'granted',
  'wait_for_update':500
});
`.trim()

export default function ConsentMode() {
  useEffect(() => {
    // Korduv külastaja: rakenda salvestatud nõusolek Google'ile kohe pärast stub'i.
    const c = readConsent()
    if (c) applyConsentMode(c)
  }, [])

  return (
    <Script id="google-consent-default" strategy="beforeInteractive">
      {DEFAULT_CONSENT}
    </Script>
  )
}
