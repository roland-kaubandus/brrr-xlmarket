"use client"

import posthog from "posthog-js"
import { PostHogProvider as PHProvider } from "posthog-js/react"
import { useEffect, useState } from "react"

const POSTHOG_KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY || ""
const POSTHOG_HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://eu.i.posthog.com"

// Session-recording valim: 10% consentinud sessioonidest (GDPR andmeminimeerimine).
// Analüütika (pageview/autocapture) käivitub KÕIGIL consentinud sessioonidel;
// salvestus (rrweb) ainult valimil, et vähendada isikuandmete mahtu.
const SESSION_RECORDING_SAMPLE = 0.1

// Moodulitasandi lipp — väldib topelt-init'i (React strict mode + consent-event).
let initialized = false

function hasAnalyticsConsent(): boolean {
  try {
    return localStorage.getItem("xlmarket_cookie_consent") === "all"
  } catch {
    return false
  }
}

function initPostHog(): boolean {
  if (initialized || !POSTHOG_KEY) return initialized
  // GDPR-värav: ilma "all"-nõusolekuta EI initsialiseerita — 0 küpsist, 0 capture'it.
  if (!hasAnalyticsConsent()) return false
  initialized = true
  posthog.init(POSTHOG_KEY, {
    api_host: POSTHOG_HOST,
    person_profiles: "identified_only",
    capture_pageview: true,
    capture_pageleave: true,
    autocapture: true,
    // Salvestus EI käivitu init'il — otsustame valimi alusel loaded-is.
    disable_session_recording: true,
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: "[data-mask]",
    },
    loaded: (ph) => {
      if (process.env.NODE_ENV === "development") ph.debug()
      // 10% consentinud sessioonidest → session replay.
      if (Math.random() < SESSION_RECORDING_SAMPLE) {
        ph.startSessionRecording()
      }
    },
  })
  return true
}

export default function PostHogProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (!POSTHOG_KEY) return
    const tryInit = () => {
      if (initPostHog()) setReady(true)
    }
    tryInit()
    // Reageeri nõusoleku-muutusele ILMA reloadita: CookieConsent "Nõustu kõigiga"
    // saadab "xlmarket-consent-changed"; "storage" katab teised vahekaardid.
    window.addEventListener("xlmarket-consent-changed", tryInit)
    window.addEventListener("storage", tryInit)
    return () => {
      window.removeEventListener("xlmarket-consent-changed", tryInit)
      window.removeEventListener("storage", tryInit)
    }
  }, [])

  // Kuni PostHog pole init'itud (nõusolek puudub), ära mähi PHProvider'isse —
  // otse-kutsed posthog.capture() singletonile jäävad enne init'i no-op'iks.
  if (!POSTHOG_KEY || !ready) return <>{children}</>

  return <PHProvider client={posthog}>{children}</PHProvider>
}
