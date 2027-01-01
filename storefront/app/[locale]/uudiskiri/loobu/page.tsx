import type { Metadata } from "next"
import Link from "@/components/SafeLink"
import { medusaProxy } from "@/lib/medusa-proxy"
import { getTranslations, t, isValidLocale, defaultLocale } from "@/lib/i18n"

export const metadata: Metadata = {
  title: "Uudiskirjast loobumine",
  description: "XLmarket newsletter unsubscribe.",
  robots: { index: false, follow: false },
}

// Loobumise kinnitusleht. Avatakse kirja lingist (?token=...). Teeb loobumise serveripoolel
// (idempotentne) ja kuvab tulemuse. Töötab alati, sõltumata kogumis-lipust.
export default async function UnsubscribePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>
  searchParams: Promise<{ token?: string }>
}) {
  const locale = (await params).locale === "en" ? "en" : "et"
  const token = (await searchParams).token || ""
  const dict = getTranslations(isValidLocale(locale) ? locale : defaultLocale)

  let state: "ok" | "unknown" | "missing" | "error" = "missing"
  if (token) {
    try {
      const r = await medusaProxy(`/store/newsletter/unsubscribe?token=${encodeURIComponent(token)}`, {
        method: "POST",
        body: JSON.stringify({ token }),
      })
      if (r.ok) state = "ok"
      else if (r.status === 404) state = "unknown"
      else state = "error"
    } catch {
      state = "error"
    }
  }

  const T = {
    ok: {
      h: t(dict, "j43.site.nlUnsubOkH"),
      p: t(dict, "j43.site.nlUnsubOkP"),
    },
    unknown: {
      h: t(dict, "j43.site.nlUnsubUnknownH"),
      p: t(dict, "j43.site.nlUnsubUnknownP"),
    },
    missing: {
      h: t(dict, "j43.site.nlUnsubMissingH"),
      p: t(dict, "j43.site.nlUnsubMissingP"),
    },
    error: {
      h: t(dict, "j43.site.nlUnsubErrorH"),
      p: t(dict, "j43.site.nlUnsubErrorP"),
    },
  }[state]

  return (
    <div className="max-w-[640px] mx-auto px-[16px] sm:px-[24px] py-[48px] sm:py-[80px]">
      <h1 className="text-[26px] sm:text-[30px] font-[700] font-[family-name:var(--font-dm-sans)] text-[#1a1a2e] mb-[12px]">
        {T.h}
      </h1>
      <p className="text-[14px] text-[#475569] leading-relaxed font-[family-name:var(--font-dm-sans)] mb-[28px]">
        {T.p}
      </p>
      <Link
        href={`/${locale}`}
        className="inline-flex items-center gap-2 text-[13px] font-[600] text-[#0b7d79] hover:text-[#0ea5a0] transition-colors"
      >
        ← {t(dict, "j43.site.nlUnsubBackHome")}
      </Link>
    </div>
  )
}
