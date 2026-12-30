"use client"

import { useState } from "react"
import { isValidEmail } from "@/lib/validation"

// Uudiskirja-vorm — SSoT (HARD RULE #5: üks komponent, mitu kutsujat/variant). Kasutatakse
// jaluse-ribas (variant="band", source="footer") ja päise-ribas (variant="header-bar",
// source="header"). Saadab /api/newsletter/subscribe → backend SINGLE opt-in (2026-12-08:
// double opt-in asendatud): aadress KOHE confirmed + TERVITUSKIRI (ei nõua klõpsu).
// Edu korral: "Aitäh! Oled uudiskirjaga liitunud." Honeypot "website" = peidetud väli
// (näeb ainult bot); inimene jätab tühjaks. Vt [[uudiskiri-nousolek-plaan]].
//
// NÄHTAVUS-GATE SIIN (KLIENT-komponent): Next.js inline'ib NEXT_PUBLIC_* klient-bundlisse
// build-ajal DefinePlugin'iga. Lippu küpsetatakse build-arg'ist (coolify-env-set →
// is_buildtime=true); väärtuse muutmine nõuab storefront'i REBUILD'i.
export const NEWSLETTER_ENABLED = process.env.NEXT_PUBLIC_NEWSLETTER_ENABLED === "true"

export type NewsletterSource = "footer" | "header"
export type NewsletterVariant = "band" | "header-bar"

// Variant-põhine stiil. band = hele/türkiis taust (tume tekst, türkiis nupp, WCAG AA);
// header-bar = kompaktne, tume-türkiis taustal (hele sisend, hele nupp).
const VARIANT = {
  band: {
    form: "flex flex-col sm:flex-row gap-2.5 w-full max-w-md",
    input:
      "flex-1 min-w-0 rounded-md bg-white border border-[#0f766e]/40 px-3.5 py-2.5 text-[14px] text-[#0f172a] placeholder:text-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#0f766e] focus:border-[#0f766e] transition",
    button:
      "shrink-0 rounded-md bg-[#0f766e] px-5 py-2.5 text-[14px] font-semibold text-white hover:bg-[#115e56] focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#0f766e] disabled:opacity-50 disabled:cursor-not-allowed transition",
    done: "text-[14px] font-medium text-[#0f766e] leading-relaxed",
    error: "text-[13px] text-[#b91c1c]",
    coming: "text-[14px] text-[#475569] italic",
  },
  "header-bar": {
    form: "flex gap-2 w-full sm:w-auto items-center",
    input:
      "flex-1 sm:flex-none sm:w-56 min-w-0 rounded bg-white border border-white/30 px-2.5 py-1.5 text-[13px] text-[#0f172a] placeholder:text-[#64748B] focus:outline-none focus:ring-2 focus:ring-white transition",
    button:
      "shrink-0 rounded bg-white px-3.5 py-1.5 text-[13px] font-semibold text-[#0f766e] hover:bg-[#f0fdfa] focus:outline-none focus:ring-2 focus:ring-white disabled:opacity-50 disabled:cursor-not-allowed transition",
    done: "text-[13px] font-medium text-white leading-relaxed",
    error: "text-[12px] text-[#fecaca]",
    coming: "text-[13px] text-white/80 italic",
  },
} as const

export default function NewsletterSignup({
  locale = "et",
  source = "footer",
  variant = "band",
  onDone,
}: {
  locale?: string
  source?: NewsletterSource
  variant?: NewsletterVariant
  onDone?: () => void
}) {
  const et = locale === "et"
  const [email, setEmail] = useState("")
  const [website, setWebsite] = useState("") // honeypot
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle")

  const S = VARIANT[variant]

  const T = {
    placeholder: et ? "Sinu e-post" : "Your email",
    submit: et ? "Telli" : "Subscribe",
    sending: et ? "Saadan…" : "Sending…",
    done: et ? "Aitäh! Oled uudiskirjaga liitunud." : "Thanks! You're subscribed.",
    error: et ? "Midagi läks valesti. Proovi hiljem uuesti." : "Something went wrong. Please try again later.",
    invalid: et ? "Sisesta kehtiv e-posti aadress." : "Please enter a valid email address.",
    aria: et ? "E-posti aadress uudiskirja jaoks" : "Email address for newsletter",
    coming: et ? "Peagi saadaval." : "Coming soon.",
  }

  // Lipp maas → "Peagi saadaval" (ei eksita külastajat katkise vormiga). Hooks on juba kutsutud
  // (Rules of Hooks) — gate alles siin.
  if (!NEWSLETTER_ENABLED) {
    return <p className={S.coming}>{T.coming}</p>
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (state === "sending") return
    if (!isValidEmail(email)) {
      setState("error")
      return
    }
    setState("sending")
    try {
      const r = await fetch("/api/newsletter/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, locale, website, source }),
      })
      // Geneeriline edu: 200 → done. 429/403/5xx → error (ei leki detaili).
      if (r.ok) {
        setState("done")
        onDone?.()
      } else {
        setState("error")
      }
    } catch {
      setState("error")
    }
  }

  if (state === "done") {
    return (
      <p className={S.done} role="status">
        {T.done}
      </p>
    )
  }

  return (
    <form onSubmit={onSubmit} noValidate className={S.form}>
      {/* Honeypot: peidetud botile-söödaks. aria-hidden + tabIndex -1 + autoComplete off. */}
      <div aria-hidden="true" style={{ position: "absolute", left: "-9999px", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden", clip: "rect(0 0 0 0)", clipPath: "inset(50%)", whiteSpace: "nowrap", border: 0 }}>
        <label htmlFor={`nl_website_${variant}`}>Website</label>
        <input
          id={`nl_website_${variant}`}
          type="text"
          name="website"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
      </div>

      <input
        type="email"
        required
        value={email}
        onChange={(e) => {
          setEmail(e.target.value)
          if (state === "error") setState("idle")
        }}
        placeholder={T.placeholder}
        aria-label={T.aria}
        className={S.input}
      />
      <button type="submit" disabled={state === "sending"} className={S.button}>
        {state === "sending" ? T.sending : T.submit}
      </button>

      {state === "error" && (
        <p className={S.error} role="alert">
          {T.error}
        </p>
      )}
    </form>
  )
}
