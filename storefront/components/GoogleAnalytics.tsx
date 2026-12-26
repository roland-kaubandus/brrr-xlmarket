"use client"

import { useEffect, useState } from "react"
import { hasAnalyticsConsent, CONSENT_EVENT } from "@/lib/consent"

// GA4 — laeb gtag.js AINULT pärast analüütika-nõusolekut (Consent Mode v2 täiendab:
// ilma nõusolekuta ei salvestata küpsiseid). no-op ilma NEXT_PUBLIC_GA_ID-ta → kood
// valmis + testitav ENNE kui Tarmo konto loob (§13). Reageerib nõusolekule ILMA reloadita.
const GA_ID = process.env.NEXT_PUBLIC_GA_ID || ""

let loaded = false

function loadGA(): boolean {
  if (loaded || !GA_ID) return loaded
  if (!hasAnalyticsConsent()) return false
  loaded = true
  const w = window as unknown as { gtag?: (...a: unknown[]) => void }
  const s = document.createElement("script")
  s.async = true
  s.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`
  document.head.appendChild(s)
  // gtag-stub + consent default on juba ConsentMode'ist. Lisa config.
  w.gtag?.("js", new Date())
  w.gtag?.("config", GA_ID, { anonymize_ip: true })
  return true
}

export default function GoogleAnalytics() {
  const [, setReady] = useState(false)

  useEffect(() => {
    if (!GA_ID) return
    const tryLoad = () => {
      if (loadGA()) setReady(true)
    }
    tryLoad()
    window.addEventListener(CONSENT_EVENT, tryLoad)
    window.addEventListener("storage", tryLoad)
    return () => {
      window.removeEventListener(CONSENT_EVENT, tryLoad)
      window.removeEventListener("storage", tryLoad)
    }
  }, [])

  return null
}
