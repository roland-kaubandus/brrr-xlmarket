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

export const OUTLET_CONDITION_CODES = ["avatud_pakend", "kasutatud", "kahjustatud"] as const
export type OutletConditionCode = (typeof OUTLET_CONDITION_CODES)[number]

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
