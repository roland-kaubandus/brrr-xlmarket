// MEIE ettevõtte (müüja/ostja) rekvisiidid = ÜKS SSoT (HARD RULE #5).
// Allikas: CMS global "et" leht (Tarmo: "üks allikas", MITTE env); puudub/katki → COMPANY_FALLBACK.
//
// Kasutus:
//  - MÜÜJA plokk kliendi-arvel/kreeditarvel/kirjas (invoice-pdf, credit-note-pdf, email).
//  - OSTJA KMKR ostuarve-pöördmaksustamise märkel (moodul 3 + raamatupidaja-eksport osturaamat):
//    "Pöördmaksustamine — ostja KMKR {vat}". See on MEIE number, MITTE tarnija oma.
//
// Tarnija ENDA KMKR tuleb config/suppliers.yaml `vat_id`-st (getSupplierTax) — eraldi väli, eraldi tähendus.

import { getPage } from "../modules/cms/db.js"
import { activeSite } from "./site-profile.js"

export interface CompanyInfo {
  name: string
  reg: string
  vat: string
  address: string
  email: string
}

// Fallback-rekvisiidid tulevad aktiivse site profiilist (config/sites/*.json company-plokk)
// — ÜKS SSoT (C5 de-dup, HARD RULE #14). Uus riik = uus profiil oma juriidilise isikuga.
export const COMPANY_FALLBACK: CompanyInfo = { ...activeSite().company }

// ref = order-number või muu kontekst logimiseks (ei mõjuta väärtust).
export async function getCompanyInfo(ref?: string | number): Promise<CompanyInfo> {
  try {
    const page = await getPage("global", "et")
    const c = (page?.content || {}) as Record<string, unknown>
    const s = (k: string) => (typeof c[k] === "string" ? (c[k] as string).trim() : "")
    const info: CompanyInfo = {
      name: s("company_name") || COMPANY_FALLBACK.name,
      reg: s("reg_number") || COMPANY_FALLBACK.reg,
      vat: s("vat_number") || COMPANY_FALLBACK.vat,
      address: s("address") || COMPANY_FALLBACK.address,
      email: s("email_info") || COMPANY_FALLBACK.email,
    }
    if (!page) {
      console.error(
        `[COMPANY] HOIATUS: CMS global puudub DB-s — kasutan rekvisiitide vaikeväärtusi (ref=${ref ?? "-"})`
      )
    }
    return info
  } catch (e) {
    // SILENT-OK: CMS-lugemis-viga → vaikimisi rekvisiidid (COMPANY_FALLBACK), dokument VALMIB
    // ikka õigete default-andmetega → EI ole andmekadu, ainult fallback-allikas.
    console.error(
      `[COMPANY] HOIATUS: CMS global lugemine kukkus — kasutan rekvisiitide vaikeväärtusi (ref=${ref ?? "-"}): ${(e as Error)?.message || e}`
    )
    return COMPANY_FALLBACK
  }
}
