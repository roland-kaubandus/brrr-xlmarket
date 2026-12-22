/**
 * Tagastuse taksonoomia SSoT (storefront pool — dropdown + sildid).
 *
 * HARD RULE #14: sildid on SÕNASTIK (et/en), MITTE `locale==='et'` ternaar → uus keel = uus väli, 0 koodi.
 * HARD RULE #5: koodid (salvestatavad enum-väärtused) on SSoT siin; backend valideerib SAMU koode
 *   `backend/src/lib/return-taxonomy.ts`-s (hard bundle-piir → koodid dubleeritud, sildid mitte).
 *   Koodi muutes uuenda MÕLEMAT (kood on ainus kattuv osa).
 *
 * Kasutus: "Loo tagastus" põhjuse-valik (part 2) + vastuvõtu dispositsiooni-valik (part 3).
 */

export type ReturnReasonCode =
  | "taganemine"
  | "defekt"
  | "transpordikahjustus"
  | "vale_toode"
  | "ei_sobinud"
  | "muu"

export interface ReturnReason {
  code: ReturnReasonCode
  et: string
  en: string
  /** "muu" nõuab vaba-teksti selgitust. */
  requires_detail: boolean
  /** Juriidiline klass (statistika: taganemine ≠ defekt). */
  legal: "withdrawal" | "warranty" | "seller_fault" | "other"
}

export const RETURN_REASONS: ReturnReason[] = [
  { code: "taganemine", et: "14-päevane taganemine", en: "14-day withdrawal", requires_detail: false, legal: "withdrawal" },
  { code: "defekt", et: "Defekt (garantii)", en: "Defect (warranty)", requires_detail: false, legal: "warranty" },
  { code: "transpordikahjustus", et: "Transpordikahjustus", en: "Transport damage", requires_detail: false, legal: "warranty" },
  { code: "vale_toode", et: "Vale toode", en: "Wrong item", requires_detail: false, legal: "seller_fault" },
  { code: "ei_sobinud", et: "Ei sobinud", en: "Did not fit", requires_detail: false, legal: "withdrawal" },
  { code: "muu", et: "Muu", en: "Other", requires_detail: true, legal: "other" },
]

export type DispositionCode = "restock" | "outlet" | "remont" | "praak" | "tarnijale"

export interface Disposition {
  code: DispositionCode
  et: string
  en: string
  /** "outlet" nõuab seisukorra-valikut. */
  requires_condition: boolean
  /** Lühike juhend operaatorile (automaatne järgmine samm). */
  next_et: string
}

export const DISPOSITIONS: Disposition[] = [
  { code: "restock", et: "Müüki tagasi", en: "Back to stock", requires_condition: false, next_et: "Dropship → märge (laoseisu haldab feed). Logi + tööjärjekord." },
  { code: "outlet", et: "Outlet", en: "Outlet", requires_condition: true, next_et: "Outlet-tööjärjekord → 'Loo Outlet-kuulutus' (foto + soovitushind)." },
  { code: "remont", et: "Remonti", en: "To repair", requires_condition: false, next_et: "Remondi-ootenimekiri. Logi + tööjärjekord." },
  { code: "praak", et: "Praak / mahakandmine", en: "Scrap / write-off", requires_condition: false, next_et: "Mahakandmise raamatupidamise-kanne (logi)." },
  { code: "tarnijale", et: "Tarnijale tagasi", en: "Back to supplier", requires_condition: false, next_et: "Tarnija-ootenimekiri (käsitsi). Logi + tööjärjekord." },
]

export type OutletConditionCode = "avatud_pakend" | "kasutatud" | "kahjustatud"

export interface OutletCondition {
  code: OutletConditionCode
  et: string
  en: string
  /** Outlet L3 sihtkategooria (product_category.id). */
  outlet_l3: string
  /**
   * Soovitatav allahindlus-% (FAAS B hinnasoovitus). ⚠️ OTSUS — Tarmo kinnitab täpsed %-d
   * Outlet-builderi ehitamisel; praegu platshoider (CAPTURE-faasis hinda ei arvutata).
   */
  suggest_discount_pct: number
}

export const OUTLET_CONDITIONS: OutletCondition[] = [
  { code: "avatud_pakend", et: "Avatud pakend", en: "Opened package", outlet_l3: "pcat_outlet_ap", suggest_discount_pct: 15 },
  { code: "kasutatud", et: "Kasutatud", en: "Used", outlet_l3: "pcat_outlet_ap", suggest_discount_pct: 30 },
  { code: "kahjustatud", et: "Kahjustatud", en: "Damaged", outlet_l3: "pcat_outlet_rp", suggest_discount_pct: 40 },
]

export function isReturnReasonCode(code: string | null | undefined): code is ReturnReasonCode {
  return !!code && RETURN_REASONS.some((x) => x.code === code)
}
export function reasonRequiresDetail(code: string | null | undefined): boolean {
  return RETURN_REASONS.find((x) => x.code === code)?.requires_detail ?? false
}

export function reasonLabel(code: string | null | undefined, locale: "et" | "en" = "et"): string {
  const r = RETURN_REASONS.find((x) => x.code === code)
  return r ? r[locale] : code || "—"
}
export function dispositionLabel(code: string | null | undefined, locale: "et" | "en" = "et"): string {
  const d = DISPOSITIONS.find((x) => x.code === code)
  return d ? d[locale] : code || "—"
}
export function outletConditionLabel(code: string | null | undefined, locale: "et" | "en" = "et"): string {
  const c = OUTLET_CONDITIONS.find((x) => x.code === code)
  return c ? c[locale] : code || "—"
}
