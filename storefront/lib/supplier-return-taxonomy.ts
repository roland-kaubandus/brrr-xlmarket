/**
 * Tarnija-tagastuse staatuse taksonoomia (Moodul 5) — storefront SSoT (koodid + eesti sildid).
 *
 * HARD RULE #5: koodid peavad kattuma backend SSoT-iga `backend/src/lib/supplier-return-taxonomy.ts`.
 *   Koodi muutes uuenda MÕLEMAT faili.
 */

export const SUPPLIER_RETURN_STATUS_CODES = [
  "esitatud",
  "kinnitatud",
  "lahendatud_raha",
  "lahendatud_asendus",
  "tagasi_lykatud",
] as const
export type SupplierReturnStatus = (typeof SUPPLIER_RETURN_STATUS_CODES)[number]

export function isSupplierReturnStatus(v: unknown): v is SupplierReturnStatus {
  return typeof v === "string" && (SUPPLIER_RETURN_STATUS_CODES as readonly string[]).includes(v)
}

export interface SupplierReturnStatusDef {
  code: SupplierReturnStatus
  et: string
  /** true = lahendatud (lõppstaatus); false = avatud (ootel). */
  resolved: boolean
}

export const SUPPLIER_RETURN_STATUSES: SupplierReturnStatusDef[] = [
  { code: "esitatud", et: "Esitatud", resolved: false },
  { code: "kinnitatud", et: "Kinnitatud", resolved: false },
  { code: "lahendatud_raha", et: "Lahendatud — raha tagasi", resolved: true },
  { code: "lahendatud_asendus", et: "Lahendatud — asendus saadud", resolved: true },
  { code: "tagasi_lykatud", et: "Tagasi lükatud", resolved: true },
]

export function supplierReturnStatusLabel(code: string | null | undefined): string {
  return SUPPLIER_RETURN_STATUSES.find((s) => s.code === code)?.et || "—"
}
