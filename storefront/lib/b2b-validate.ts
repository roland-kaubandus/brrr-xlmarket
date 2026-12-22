// b2b-validate.ts — B2B andmete kontroll (SSoT, HARD RULE #5: üks transform, kaks kutsujat).
//
// Tarmo 2026-12-22: leht on suunatud Eestile → KÕIGILE 24% Eesti KM (ka EL-firmadele).
// Pöördmaksustamist EI tehta (vt config/locales/<xx>.json `vat.reverseChargeEnabled: false`).
// KMKR + registrikood kontrollitakse AINULT ANDMETE ÕIGSUSEKS — EI muuda maksu.
//
// Kaks ametlikku allikat (tasuta, võtmeta — TÕENDATUD live 2026-12-22):
//   1. VIES REST — EL KMKR-numbri kehtivus + firma nimi/aadress allikast.
//      POST https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number
//      Body {countryCode, vatNumber} (number ILMA riigi-prefiksita). Vastus {valid, name, address}.
//   2. Äriregister autocomplete — EE registrikood → firma nimi + aadress.
//      GET https://ariregister.rik.ee/est/api/autocomplete?q=<regCode>
//      Vastus {status, data:[{reg_code, name, legal_address, ...}]}.
//      ⚠️ KONTROLLIMATA: äriregister autocomplete EI tagasta KMKR-numbrit (ei ole tasuta
//      reaalaja-allikat registrikood→KMKR). KMKR sisestab kasutaja → VIES kinnitab.
//
// ⚙️ Teenus maas / timeout / võrguviga → `checked: false`. Kutsuja laseb tellimuse LÄBI
//    (Tarmo: "VIES/äriregister maas → tellimus läheb läbi, XL Adminis märge 'andmed kontrollimata'").

const VIES_URL =
  "https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number"
const ARIREGISTER_URL = "https://ariregister.rik.ee/est/api/autocomplete"
const FETCH_TIMEOUT_MS = 6000

/** EL riigikoodid (VIES katab need). Kasutatakse KMKR-prefiksi valideerimiseks. */
export const EU_COUNTRY_CODES = [
  "AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "EL", "ES", "FI", "FR",
  "HR", "HU", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO",
  "SE", "SI", "SK",
] as const

export type ViesResult =
  // Kontroll õnnestus — VIES vastas:
  | { checked: true; valid: boolean; name: string | null; address: string | null }
  // Kontroll EI õnnestunud (teenus maas / timeout / vigane sisend) — tellimus läheb läbi:
  | { checked: false; reason: "service_down" | "bad_format" }

export type AriregResult =
  | { checked: true; found: boolean; name: string | null; address: string | null; regCode: string | null }
  | { checked: false; reason: "service_down" | "bad_format" }

/**
 * KMKR-numbri normaliseerimine → {countryCode, number}.
 * Lubab sisendit "EE100217007", "ee 100217007", "100217007" (eeldab EE kui prefiks puudub ja 9 numbrit).
 * Vigane → null.
 */
export function parseVatNumber(
  raw: string,
  fallbackCountry = "EE",
): { countryCode: string; number: string } | null {
  if (!raw) return null
  const cleaned = raw.toUpperCase().replace(/[\s.\-]/g, "")
  // Prefiksiga: 2 tähte + ülejäänu
  const m = cleaned.match(/^([A-Z]{2})([0-9A-Z]+)$/)
  if (m) {
    const cc = m[1] === "GR" ? "EL" : m[1] // Kreeka VIES-is = EL
    return { countryCode: cc, number: m[2] }
  }
  // Prefiksita, ainult numbrid → eeldame fallback-riigi
  if (/^[0-9]+$/.test(cleaned)) {
    return { countryCode: fallbackCountry, number: cleaned }
  }
  return null
}

/** Eesti KMKR vorming: EE + 9 numbrit (nt EE100217007). */
export function isEstonianVatFormat(raw: string): boolean {
  const p = parseVatNumber(raw, "EE")
  return !!p && p.countryCode === "EE" && /^\d{9}$/.test(p.number)
}

/** Eesti registrikood: täpselt 8 numbrit. */
export function isEstonianRegCodeFormat(raw: string): boolean {
  return /^\d{8}$/.test((raw || "").trim())
}

/**
 * Firma-nime normaliseerimine võrdluseks (KMKR VIES-nimi vs äriregistri-nimi, Tarmo p3).
 * Eemaldab juriidilise vormi lühendid + kirjavahemärgid → võrdleb tuuma.
 */
export function normalizeCompanyName(s: string): string {
  return (s || "")
    .toUpperCase()
    .replace(
      /\b(OSAÜHING|OÜ|AKTSIASELTS|AS|TÄISÜHING|USALDUSÜHING|MITTETULUNDUSÜHING|MTÜ|FIE|SIHTASUTUS|SA|TÜ|UÜ|LTD|LIMITED|GMBH|OY|AB|SARL|SA\.?R\.?L|BV|B\.?V|LLC|INC|SP\.? Z\.? O\.?O)\b/g,
      " ",
    )
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
}

/** Kaks firma-nime kuuluvad samale firmale? Tolerantne (üks sisaldab teist). Tühi → ei blokeeri. */
export function companyNamesMatch(a: string | null, b: string | null): boolean {
  const na = normalizeCompanyName(a || "")
  const nb = normalizeCompanyName(b || "")
  if (!na || !nb) return true
  return na === nb || na.includes(nb) || nb.includes(na)
}

/** resolveB2bBuyer vea-võtmed (= b2b-messages.ts B2bMessageKey alamhulk). */
export type B2bResolveError =
  | "regBadFormat"
  | "regNotFound"
  | "vatInvalid"
  | "vatBadFormat"
  | "nameMismatch"

export type B2bResolution =
  | {
      ok: true
      companyName: string
      nameSource: "ariregister" | "vies" | "manual"
      vatVerdict: "valid" | "invalid" | "unchecked" | "none"
      checkStatus: "verified" | "unchecked"
      regCode: string | null
      vat: string | null
    }
  | { ok: false; errorKey: B2bResolveError }

/**
 * ⭐ SERVERI-POOLNE AUTORITEETNE B2B-nime lahendus (SSoT, HARD RULE #5). Kassa-route KUTSUB seda
 * tellimuse loomisel → nimi tuleb ALLIKAST (äriregister/VIES), MITTE ostjalt. Käsitsi saadetud
 * vale nimega päring → nimi ASENDATAKSE autoriteetse omaga või tellimus lükatakse tagasi.
 *
 * - EE-firma (mitte-EE KMKR puudub): registrikood KOHUSTUSLIK → nimi äriregistrist. Olematu → ok:false.
 * - Välisfirma (mitte-EE KMKR): KMKR KOHUSTUSLIK → nimi VIES-ist. Invalid → ok:false.
 * - KMKR + reg mõlemad (EE): VIES-nimi peab kuuluma samale firmale (nameMismatch muidu).
 * - Allikas maas (checked:false) → ok:true, checkStatus:"unchecked" (tellimus läheb läbi, Tarmo p5).
 */
export async function resolveB2bBuyer(input: {
  providedName?: string | null
  regCode?: string | null
  vat?: string | null
}): Promise<B2bResolution> {
  const provided = (input.providedName || "").trim()
  const reg = (input.regCode || "").trim()
  const vatRaw = (input.vat || "").trim()
  const parsedVat = vatRaw ? parseVatNumber(vatRaw, "EE") : null
  const vatNorm = parsedVat ? parsedVat.countryCode + parsedVat.number : ""
  const isForeign = !!parsedVat && parsedVat.countryCode !== "EE"

  // Vigane KMKR-vorming (ei parsitav / mitte-EL riik) → tagasi.
  if (vatRaw && (!parsedVat || !(EU_COUNTRY_CODES as readonly string[]).includes(parsedVat.countryCode))) {
    return { ok: false, errorKey: "vatBadFormat" }
  }

  if (isForeign) {
    const vies = await validateVatVies(parsedVat!.countryCode, parsedVat!.number)
    if (!vies.checked) {
      return { ok: true, companyName: provided, nameSource: "manual", vatVerdict: "unchecked", checkStatus: "unchecked", regCode: reg || null, vat: vatNorm }
    }
    if (!vies.valid) return { ok: false, errorKey: "vatInvalid" }
    if (vies.name) {
      return { ok: true, companyName: vies.name, nameSource: "vies", vatVerdict: "valid", checkStatus: "verified", regCode: reg || null, vat: vatNorm }
    }
    // Kehtiv, aga VIES ei anna nime (mõni riik varjab) → kontrollimata (Tarmo p2).
    return { ok: true, companyName: provided, nameSource: "manual", vatVerdict: "valid", checkStatus: "unchecked", regCode: reg || null, vat: vatNorm }
  }

  // EE-firma: registrikood KOHUSTUSLIK.
  if (!isEstonianRegCodeFormat(reg)) return { ok: false, errorKey: "regBadFormat" }
  const arireg = await lookupEstonianCompany(reg)
  if (!arireg.checked) {
    return { ok: true, companyName: provided, nameSource: "manual", vatVerdict: vatNorm ? "unchecked" : "none", checkStatus: "unchecked", regCode: reg, vat: vatNorm || null }
  }
  if (!arireg.found) return { ok: false, errorKey: "regNotFound" }
  const regName = arireg.name || provided
  let vatVerdict: "valid" | "invalid" | "unchecked" | "none" = "none"
  if (vatNorm) {
    const vies = await validateVatVies(parsedVat!.countryCode, parsedVat!.number)
    if (!vies.checked) vatVerdict = "unchecked"
    else if (!vies.valid) return { ok: false, errorKey: "vatInvalid" }
    else {
      vatVerdict = "valid"
      if (vies.name && !companyNamesMatch(vies.name, regName)) {
        return { ok: false, errorKey: "nameMismatch" }
      }
    }
  }
  return { ok: true, companyName: regName, nameSource: "ariregister", vatVerdict, checkStatus: "verified", regCode: reg, vat: vatNorm || null }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<Response> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: ctrl.signal })
  } finally {
    clearTimeout(t)
  }
}

/**
 * VIES KMKR-kontroll. countryCode = EL riigikood (EE/LT/DE/...), vatNumber = number ILMA prefiksita.
 * Tagastab {checked:true, valid, name, address} või {checked:false} kui VIES maas.
 */
export async function validateVatVies(
  countryCode: string,
  vatNumber: string,
): Promise<ViesResult> {
  const cc = (countryCode || "").toUpperCase()
  const num = (vatNumber || "").replace(/[\s.\-]/g, "").toUpperCase()
  if (cc.length !== 2 || !num) return { checked: false, reason: "bad_format" }
  try {
    const res = await fetchWithTimeout(VIES_URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ countryCode: cc, vatNumber: num }),
    })
    if (!res.ok) return { checked: false, reason: "service_down" }
    const data: any = await res.json()
    // VIES "valid" puudub → teenuse-pool ei suutnud päringut töödelda (NOT_PROCESSED).
    if (typeof data?.valid !== "boolean") return { checked: false, reason: "service_down" }
    const clean = (v: unknown) =>
      typeof v === "string" && v.trim() && v.trim() !== "---" ? v.trim() : null
    return {
      checked: true,
      valid: data.valid === true,
      name: clean(data.name),
      address: clean(data.address),
    }
  } catch {
    return { checked: false, reason: "service_down" }
  }
}

/**
 * Äriregister: EE registrikood → firma nimi + aadress (ametlik allikas).
 * ⚠️ KMKR-i EI tagasta (vt faili-päis). Tagastab {checked:false} kui äriregister maas.
 */
export async function lookupEstonianCompany(regCode: string): Promise<AriregResult> {
  const code = (regCode || "").trim()
  if (!/^\d{8}$/.test(code)) return { checked: false, reason: "bad_format" }
  try {
    const url = `${ARIREGISTER_URL}?q=${encodeURIComponent(code)}&results=5`
    const res = await fetchWithTimeout(url, {
      method: "GET",
      headers: { accept: "application/json" },
    })
    if (!res.ok) return { checked: false, reason: "service_down" }
    const data: any = await res.json()
    if (data?.status !== "OK" || !Array.isArray(data?.data)) {
      return { checked: false, reason: "service_down" }
    }
    // Täpne registrikoodi-vaste (autocomplete võib tagastada mitu)
    const hit = data.data.find((d: any) => String(d?.reg_code) === code)
    if (!hit) return { checked: true, found: false, name: null, address: null, regCode: null }
    return {
      checked: true,
      found: true,
      name: typeof hit.name === "string" ? hit.name.trim() : null,
      address: typeof hit.legal_address === "string" ? hit.legal_address.trim() : null,
      regCode: code,
    }
  } catch {
    return { checked: false, reason: "service_down" }
  }
}
