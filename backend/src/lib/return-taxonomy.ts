/**
 * Tagastuse taksonoomia — backend valideerimine (koodi-hulgad).
 *
 * HARD RULE #5: koodid peavad kattuma storefront SSoT-iga `storefront/lib/return-taxonomy.ts`.
 *   Hard bundle-piir (storefront ≠ backend) → ainult KOODID on siin dubleeritud (sildid elavad
 *   storefrontis). Koodi lisades/muutes uuenda MÕLEMAT faili.
 */

export const RETURN_REASON_CODES = [
  "taganemine",
  "defekt",
  "transpordikahjustus",
  "vale_toode",
  "ei_sobinud",
  "muu",
] as const
export type ReturnReasonCode = (typeof RETURN_REASON_CODES)[number]

export const DISPOSITION_CODES = ["restock", "outlet", "remont", "praak", "tarnijale"] as const
export type DispositionCode = (typeof DISPOSITION_CODES)[number]

// 4 SEISUNDIT (Tarmo 2026-12-29): avatud/rikutud pakend = toode uus; kasutatud/kahjustatud = kasutatud/puudusega.
export const OUTLET_CONDITION_CODES = ["avatud_pakend", "rikutud_pakend", "kasutatud", "kahjustatud"] as const
export type OutletConditionCode = (typeof OUTLET_CONDITION_CODES)[number]

/** Seisundid, mis NÕUAVAD puuduste-kirjeldust (disposition_detail) — klient peab puudused nägema. */
export const OUTLET_CONDITIONS_REQUIRING_DETAIL: ReadonlySet<OutletConditionCode> = new Set([
  "kasutatud",
  "kahjustatud",
])
export function outletConditionRequiresDetail(v: unknown): boolean {
  return typeof v === "string" && OUTLET_CONDITIONS_REQUIRING_DETAIL.has(v as OutletConditionCode)
}

export function isReturnReasonCode(v: unknown): v is ReturnReasonCode {
  return typeof v === "string" && (RETURN_REASON_CODES as readonly string[]).includes(v)
}
export function isDispositionCode(v: unknown): v is DispositionCode {
  return typeof v === "string" && (DISPOSITION_CODES as readonly string[]).includes(v)
}
export function isOutletConditionCode(v: unknown): v is OutletConditionCode {
  return typeof v === "string" && (OUTLET_CONDITION_CODES as readonly string[]).includes(v)
}

/** Dispositsioonid, mis nõuavad seisukorra-koodi (outlet). */
export const DISPOSITIONS_REQUIRING_CONDITION: ReadonlySet<DispositionCode> = new Set(["outlet"])

/**
 * Seisund → Outlet-alamkategooria ID (product_category.id). Outlet-toode seotakse selle
 * kategooriaga → badge rändab kaasa (Meili category_handles). SSoT kattub storefront
 * return-taxonomy.ts outlet_l3 väljaga (hard bundle-piir → dubleeritud; muutes uuenda MÕLEMAT).
 * Kategooriad: migration 030 (ap/rp) + 033 (ku/df).
 */
export const OUTLET_CONDITION_CATEGORY: Readonly<Record<OutletConditionCode, string>> = {
  avatud_pakend: "pcat_outlet_ap",
  rikutud_pakend: "pcat_outlet_rp",
  kasutatud: "pcat_outlet_ku",
  kahjustatud: "pcat_outlet_df",
}
export function outletConditionCategoryId(v: unknown): string | null {
  return isOutletConditionCode(v) ? OUTLET_CONDITION_CATEGORY[v] : null
}

/**
 * Seisund → feedi g:condition (Google/Meta/osta.ee). avatud/rikutud pakend = toode uus,
 * pakend avatud/kahjustatud → "used" (Google ei luba "new" avatud pakendile). kasutatud → "used".
 * kahjustatud → "used" (defekt kirjeldatakse feedi tekstis + tootelehel). "refurbished" ei kasutata
 * praegu (tagastatud kaup pole tehase-taastatud). SSoT — feed-common.mjs loeb siit.
 */
export function outletConditionFeedCondition(v: unknown): "used" {
  return "used"
}
