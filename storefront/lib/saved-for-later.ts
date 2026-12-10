/**
 * "Salvesta hiljemaks" (Save for later) — külalise localStorage-nimekiri.
 *
 * ERISTUS lemmikutest (xlmarket_wishlist):
 *   - Lemmik = "võib-olla" (brauseri soovinimekiri, jääb nagu on).
 *   - Hiljemaks = "kindlasti ostan, aga mitte täna" — toode VIIAKSE ostukorvist välja siia.
 *
 * Külaline: localStorage (try/catch safe-storage kaudu). Sisseloginud konto-sünk + külalise-nimekirja
 * liitmine sisselogimisel = Pakett 2 osa C (hiljem) — see moodul on ÜKSNES külalise-kiht.
 *
 * Salvestame AINULT minimaalse hetktõmmise (handle = võti, variant_id + nimi + pilt kohe-kuvamiseks).
 * VÄRSKE hind + laoseis tõmmatakse render-ajal /api/product/[handle] kaudu (SavedForLaterSection),
 * et nimekiri ei näitaks aegunud hinda/laoseisu. handle on stabiilne võti (tooted 1-variant).
 */
import { safeReadJSON, safeWriteJSON } from "@/lib/safe-storage"

export type SavedItem = {
  handle: string
  variant_id: string | null
  title: string
  thumbnail: string | null
}

export const SAVED_FOR_LATER_KEY = "xlmarket_saved_for_later"

const MAX_SAVED = 100 // mõistlik ülempiir (localStorage kvoot + UI)

export function readSaved(): SavedItem[] {
  const items = safeReadJSON<SavedItem[]>(SAVED_FOR_LATER_KEY, [])
  // Kaitse rikutud/osaliste kirjete vastu (self-heal): nõua stringi-handle't.
  return Array.isArray(items) ? items.filter((i) => i && typeof i.handle === "string" && i.handle.length > 0) : []
}

export function isSaved(handle: string): boolean {
  return readSaved().some((i) => i.handle === handle)
}

/** Lisab (de-dup handle'il, uusim ees). Tagastab uue nimekirja. */
export function addSaved(item: SavedItem): SavedItem[] {
  const items = readSaved()
  if (items.some((i) => i.handle === item.handle)) return items
  const next = [item, ...items].slice(0, MAX_SAVED)
  safeWriteJSON(SAVED_FOR_LATER_KEY, next)
  return next
}

/** Eemaldab handle'i järgi. Tagastab uue nimekirja. */
export function removeSaved(handle: string): SavedItem[] {
  const next = readSaved().filter((i) => i.handle !== handle)
  safeWriteJSON(SAVED_FOR_LATER_KEY, next)
  return next
}
