"use client"

import { useState } from "react"
import { isValidEmail } from "@/lib/validation"

// "Teata, kui saabub" vorm — näidatakse AINULT ajutiselt-otsas toote lehel (ProductPurchasePanel,
// in_stock=false JA EI arhiveeritud). Klient jätab e-posti → POST /api/stock-notify → backend lisab
// soovi-rea (STOCK_NOTIFY_ENABLED väravdab); kui toode tuleb laost tagasi, saadab ÜHE teate.
// Honeypot "website" = peidetud botile-söödaks. Vastus geneeriline (ei leki, kas rida juba olemas).
export default function StockNotifyForm({
  productId,
  handle,
  locale = "et",
}: {
  productId: string
  handle?: string | null
  locale?: string
}) {
  const et = locale === "et"
  const [email, setEmail] = useState("")
  const [website, setWebsite] = useState("") // honeypot
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle")

  const T = {
    prompt: et ? "Teata mulle, kui see toode on taas laos:" : "Notify me when this product is back in stock:",
    placeholder: et ? "Sinu e-post" : "Your email",
    submit: et ? "Teata mulle" : "Notify me",
    sending: et ? "Saadan…" : "Sending…",
    done: et ? "Aitäh! Teatame sulle e-postiga, kui toode saabub." : "Thanks! We'll email you when it's back.",
    error: et ? "Midagi läks valesti. Proovi hiljem uuesti." : "Something went wrong. Please try again later.",
    aria: et ? "E-posti aadress laoteate jaoks" : "Email address for stock notification",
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
      const r = await fetch("/api/stock-notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, product_id: productId, handle: handle ?? null, locale, website }),
      })
      if (r.ok) setState("done")
      else setState("error")
    } catch {
      setState("error")
    }
  }

  if (state === "done") {
    return (
      <p className="text-sm font-medium text-[#059669] leading-relaxed mt-3" role="status">
        {T.done}
      </p>
    )
  }

  return (
    <form onSubmit={onSubmit} noValidate className="mt-3">
      <p className="text-sm text-[#475569] mb-2">{T.prompt}</p>
      {/* Honeypot: peidetud botile-söödaks (aria-hidden + tabIndex -1 + autoComplete off). */}
      <div aria-hidden="true" style={{ position: "absolute", left: "-9999px", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden", clip: "rect(0 0 0 0)", clipPath: "inset(50%)", whiteSpace: "nowrap", border: 0 }}>
        <label htmlFor="sn_website">Website</label>
        <input
          id="sn_website"
          type="text"
          name="website"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
      </div>
      <div className="flex flex-col sm:flex-row gap-2.5 w-full max-w-md">
        <input
          type="email"
          required
          aria-label={T.aria}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value)
            if (state === "error") setState("idle")
          }}
          placeholder={T.placeholder}
          className="flex-1 min-w-0 rounded-md bg-white border border-[#CBD5E1] px-3.5 py-2.5 text-[14px] text-[#0f172a] placeholder:text-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#0ea5a0] focus:border-[#0ea5a0] transition"
        />
        <button
          type="submit"
          disabled={state === "sending"}
          className="shrink-0 rounded-md bg-[#0f766e] px-5 py-2.5 text-[14px] font-semibold text-white hover:bg-[#115e56] focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#0f766e] disabled:opacity-50 disabled:cursor-not-allowed transition"
        >
          {state === "sending" ? T.sending : T.submit}
        </button>
      </div>
      {state === "error" && <p className="text-[13px] text-[#b91c1c] mt-2">{T.error}</p>}
    </form>
  )
}
