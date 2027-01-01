import type { ReactNode } from "react"
import type { GlobalContent } from "@/lib/cms"
import { getTranslations, t, isValidLocale, defaultLocale } from "@/lib/i18n"

/**
 * Ettevõtte andmete plokk — ÜKS SSoT-render (CMS "global").
 * Kasutajad: Meist (meist/page.tsx), Kontakt (kontakt/page.tsx).
 * Jalus renderdab oma kompaktse rea otse (teine paigutus), sama SSoT-st.
 * Andmed EI ole siin kõvakodeeritud — tulevad getGlobalCms()-ist (HARD RULE #5: üks allikas, mitu kutsujat).
 */
export function CompanyInfoBlock({ g, locale }: { g: GlobalContent; locale: string }) {
  const dict = getTranslations(isValidLocale(locale) ? locale : defaultLocale)
  const rows: Array<[string, ReactNode]> = []
  if (g.address) rows.push([t(dict, "j43.site.companyAddress"), g.address])
  if (g.phone)
    rows.push([
      t(dict, "j43.site.companyPhone"),
      <a key="tel" href={`tel:${g.phone.replace(/\s/g, "")}`} className="hover:text-[#0b7d79] transition-colors">{g.phone}</a>,
    ])
  if (g.email_info)
    rows.push([
      t(dict, "j43.site.companyEmail"),
      <a key="em" href={`mailto:${g.email_info}`} className="hover:text-[#0b7d79] transition-colors">{g.email_info}</a>,
    ])
  if (g.email_b2b)
    rows.push([
      t(dict, "j43.site.companyB2b"),
      <a key="b2b" href={`mailto:${g.email_b2b}`} className="hover:text-[#0b7d79] transition-colors">{g.email_b2b}</a>,
    ])
  if (g.reg_number) rows.push([t(dict, "j43.site.companyRegNo"), g.reg_number])
  if (g.vat_number) rows.push([t(dict, "j43.site.companyVatNo"), g.vat_number])

  return (
    <div className="mt-[32px] max-w-[720px] rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-[20px] sm:p-[24px] font-[family-name:var(--font-dm-sans)]">
      <div className="text-[16px] font-[700] text-[#1a1a2e] mb-[14px]">{g.company_name}</div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-[16px] gap-y-[8px] text-[14px] text-[#555555]">
        {rows.map(([label, value], i) => (
          <div key={i} className="contents">
            <dt className="font-[600] text-[#1a1a2e] whitespace-nowrap">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
