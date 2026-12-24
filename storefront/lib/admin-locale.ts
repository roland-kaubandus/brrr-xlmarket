/**
 * XL Admin keele-valik — ÜKS lüliti-punkt (HARD RULE #14).
 *
 * Admin-lehed EI ole `[locale]` marsruudi all, seega locale'i ei tule URL-ist.
 * See moodul on AINUS koht, kust admin oma keele saab. Täna = eesti (`defaultLocale`).
 * Tulevik: sea küpsis `xlm_admin_locale` → admin lülitub teise keelde ILMA koodimuutuseta
 * (nõue: `messages/<locale>.json` `admin` namespace on tõlgitud). 0 `locale===` ternaari.
 */
import { cookies } from "next/headers"
import { type Locale, isValidLocale, defaultLocale } from "./i18n"

export async function getAdminLocale(): Promise<Locale> {
  try {
    const c = await cookies()
    const v = c.get("xlm_admin_locale")?.value
    if (v && isValidLocale(v)) return v
  } catch {
    /* cookies() võib puududa väljaspool päringu-konteksti → vaikimisi */
  }
  return defaultLocale
}
