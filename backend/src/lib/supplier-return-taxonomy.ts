/**
 * Tarnija-tagastuse staatuse taksonoomia (Moodul 5) — backend SSoT (koodid).
 *
 * HARD RULE #5: koodid peavad kattuma storefront SSoT-iga `storefront/lib/supplier-return-taxonomy.ts`
 *   (bundle-piir → koodid dubleeritud, sildid elavad storefrontis). Koodi muutes uuenda MÕLEMAT.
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

/** "Avatud" (lahendamata) staatused — >30 p → Telegram-hoiatus. */
export const OPEN_SUPPLIER_RETURN_STATUSES: ReadonlySet<SupplierReturnStatus> = new Set([
  "esitatud",
  "kinnitatud",
])

/** Lõppstaatus (lahendatud) — resolved_at peaks olema täidetud. */
export function isResolvedStatus(s: SupplierReturnStatus): boolean {
  return !OPEN_SUPPLIER_RETURN_STATUSES.has(s)
}

/**
 * Eesti sildid (Telegram-hoiatuse loetavuse jaoks). Sildid elavad peamiselt storefrontis,
 * aga öine job jookseb backendis (bundle-piir) → vajalik miinimum-kaart siin.
 */
const SUPPLIER_RETURN_STATUS_LABELS: Record<string, string> = {
  esitatud: "Esitatud",
  kinnitatud: "Kinnitatud",
  lahendatud_raha: "Lahendatud — raha tagasi",
  lahendatud_asendus: "Lahendatud — asendus saadud",
  tagasi_lykatud: "Tagasi lükatud",
}

export function supplierReturnStatusLabel(code: string | null | undefined): string {
  return (code && SUPPLIER_RETURN_STATUS_LABELS[code]) || "—"
}
