"use client"

import { useEffect } from "react"
import { hasMarketingConsent, CONSENT_EVENT } from "@/lib/consent"

// Meta Pixel — initsialiseerub AINULT pärast turundus-nõusolekut (lib/consent.ts SSoT).
// no-op ilma NEXT_PUBLIC_META_PIXEL_ID-ta → kood valmis + testitav ENNE konto loomist (§13).
// E-poe sündmused (ViewContent/AddToCart/InitiateCheckout/Purchase) tulevad lib/track.ts-ist.
// Reageerib nõusolekule ILMA reloadita (CONSENT_EVENT + storage).
const PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID || ""

let initialized = false

function initPixel(): void {
  if (initialized || !PIXEL_ID) return
  if (!hasMarketingConsent()) return
  if (typeof window === "undefined") return
  initialized = true

  // fbevents.js loader (ametlik Meta snippet, ilma PageView autokutseta — teeme ise).
  if (!window.fbq) {
    const f: any = (window.fbq = function (...args: any[]) {
      f.callMethod ? f.callMethod(...args) : f.queue.push(args)
    })
    f.push = f
    f.loaded = true
    f.version = "2.0"
    f.queue = []
    window._fbq = f
    const s = document.createElement("script")
    s.async = true
    s.src = "https://connect.facebook.net/en_US/fbevents.js"
    document.head.appendChild(s)
  }
  window.fbq("init", PIXEL_ID)
  window.fbq("track", "PageView")
}

export default function MetaPixel() {
  useEffect(() => {
    if (!PIXEL_ID) return
    initPixel()
    window.addEventListener(CONSENT_EVENT, initPixel)
    window.addEventListener("storage", initPixel)
    return () => {
      window.removeEventListener(CONSENT_EVENT, initPixel)
      window.removeEventListener("storage", initPixel)
    }
  }, [])

  return null
}

declare global {
  interface Window {
    fbq: any
    _fbq: any
  }
}
