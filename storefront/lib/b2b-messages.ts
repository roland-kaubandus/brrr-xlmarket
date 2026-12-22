// b2b-messages.ts — B2B kontrolli kasutaja-teated per-locale (HARD RULE #14).
//
// Kassaleht kasutab inline-ternaare (locale === "et"); B2B-teated koondatud siia ÜHTE
// kaardistusse → uus keel = uus locale-võti SIIN, 0 koodimuudatust mujal. Tundmatu locale →
// defaultLocale (et). Platsihoidja {name} asendatakse kuvamisel.

import { defaultLocale } from "./i18n"

export type B2bMessageKey =
  | "checking"
  | "vatValid"       // {name}
  | "vatInvalid"
  | "vatUnchecked"
  | "vatBadFormat"
  | "regFound"       // {name}
  | "regNotFound"
  | "regUnchecked"
  | "regBadFormat"
  | "nameMismatch"
  | "nameLockedReg"  // vihje: nimi tuleb äriregistrist, lukus
  | "nameLockedVies" // vihje: nimi tuleb VIES-ist, lukus
  | "nameManualDown" // vihje: allikas maas → sisesta nimi käsitsi
  | "regRequired"

type Dict = Record<B2bMessageKey, string>

const MESSAGES: Record<string, Dict> = {
  et: {
    checking: "Kontrollin…",
    vatValid: "KMKR kehtiv (VIES): {name}",
    vatInvalid: "See KMKR-number ei kehti VIES-is. Kontrolli numbrit.",
    vatUnchecked:
      "KMKR-i ei õnnestunud hetkel kontrollida (VIES kättesaamatu). Tellimus läheb siiski läbi, märgime 'andmed kontrollimata'.",
    vatBadFormat: "KMKR vale vorming (nt EE100217007).",
    regFound: "Äriregistrist leitud: {name}",
    regNotFound: "Seda registrikoodi ei leitud äriregistrist. Kontrolli numbrit.",
    regUnchecked:
      "Äriregister hetkel kättesaamatu — sisesta firma nimi käsitsi. Tellimus läheb siiski läbi.",
    regBadFormat: "Registrikood peab olema 8 numbrit.",
    nameMismatch:
      "KMKR-number kuulub teisele firmale kui registrikood. Kontrolli, et KMKR ja registrikood oleksid sama ettevõtte omad.",
    nameLockedReg: "Nimi tuleb äriregistrist — ei saa käsitsi muuta.",
    nameLockedVies: "Nimi tuleb VIES-ist — ei saa käsitsi muuta.",
    nameManualDown: "Allikas hetkel kättesaamatu — sisesta nimi käsitsi (märgime 'kontrollimata').",
    regRequired:
      "Eesti ettevõttena tellimiseks on registrikood kohustuslik. Kui see puudub, osta eraisikuna.",
  },
  en: {
    checking: "Checking…",
    vatValid: "VAT number valid (VIES): {name}",
    vatInvalid: "This VAT number is not valid in VIES. Please check the number.",
    vatUnchecked:
      "Could not verify the VAT number right now (VIES unavailable). Your order will still go through; we will mark it 'data unverified'.",
    vatBadFormat: "Invalid VAT number format (e.g. EE100217007).",
    regFound: "Found in business register: {name}",
    regNotFound: "This registry code was not found in the business register. Please check it.",
    regUnchecked:
      "Business register is unavailable right now — please enter the company name manually. Your order will still go through.",
    regBadFormat: "Registry code must be 8 digits.",
    nameMismatch:
      "The VAT number belongs to a different company than the registry code. Please make sure the VAT number and registry code are for the same company.",
    nameLockedReg: "The name comes from the business register — it cannot be edited manually.",
    nameLockedVies: "The name comes from VIES — it cannot be edited manually.",
    nameManualDown: "The source is unavailable right now — please enter the name manually (we will mark it 'unverified').",
    regRequired:
      "A registry code is required to order as an Estonian company. If you don't have one, please order as a private person.",
  },
}

/** B2B-teade locale + võtme järgi; {name} asendatakse kui antud. Tundmatu locale → defaultLocale. */
export function b2bMessage(
  locale: string | undefined,
  key: B2bMessageKey,
  vars?: { name?: string | null },
): string {
  const dict = (locale && MESSAGES[locale]) || MESSAGES[defaultLocale] || MESSAGES.et
  let s = dict[key]
  if (vars?.name) s = s.replace("{name}", vars.name)
  else s = s.replace("{name}", "").replace(/[:\s]+$/, "")
  return s
}
