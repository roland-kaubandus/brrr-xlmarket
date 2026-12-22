/**
 * return-guards — JAGATUD tagastuse-väravad (HARD RULE #5 SSoT: üks moodul, kõik route'id).
 *
 * Kaks kaitset, mis väldivad #49/#24 intsidenti (2026-12-21):
 *
 *   1. checkReturnableQuantities — TOPELT-TAGASTUSE/TOPELT-KREEDITARVE kaitse.
 *      Kumulatiivne reegel: iga rea kohta
 *        available = fulfilled_quantity − return_requested_quantity − return_received_quantity
 *      Kui soovitud kogus > available → EESTIKEELNE viga + viide olemasolevale tagastusele.
 *      JUUR: Medusa natiiv-guard kontrollib AINULT pending `return_requested ≤ fulfilled`, MITTE
 *      kumulatiivset (requested+received). Kui esimene tagastus on vastu võetud (requested→0),
 *      saab uuesti nõuda → kumulatiivne ületab väljastatu → teine kreeditarve. (Tõestatud: tellimus
 *      #24 rida ordli_…1JG9F — fulfilled 1, return_received 2, 2 kreeditarvet KR-00001+KR-00002.)
 *
 *   2. assertReturnActive — TÜHISTATUD TAGASTUS = toimingud keelatud (review/receive/refund).
 *      JUUR: tühistatud #10 näitas UI-s aktiivseid nuppe → Saabus/Vastab klõbiti → review salvestus.
 *
 * NB: DB-tasandi kõva invariant on migratsioonis (trigger return_item + xl_return_review peal) —
 * see server-värav annab PUHTA eestikeelse UX-i ENNE Medusa-kutset; trigger on viimane kaitse
 * (ka Medusa /app-i kaudu). Kaitse sügavuti.
 */
import { Client } from "pg"

export function makeReturnGuardClient(): Client {
  if (process.env.DATABASE_URL) return new Client({ connectionString: process.env.DATABASE_URL })
  return new Client({
    host: process.env.PGHOST || "localhost",
    port: Number(process.env.PGPORT) || 5435,
    user: process.env.PGUSER || "xlmarket",
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || "xlmarket",
  })
}

export interface ReturnableCheckItem {
  id: string // order line item id (ordli_…)
  quantity: number
}

export interface ReturnableResult {
  ok: boolean
  error?: string // eestikeelne, kliendile ohutu
}

/**
 * Kontrollib, et ükski rida ei ületaks SAADAOLEVAT tagastatavat kogust (kumulatiivne).
 * Loeb Medusa autoriteetsed loendurid (order_item, max version). Tagastab esimese rikkuva
 * rea eestikeelse vea. EI ava transaktsiooni/ei kirjuta — ainult lugemine (read-only).
 */
export async function checkReturnableQuantities(
  c: Client,
  orderId: string,
  items: ReturnableCheckItem[]
): Promise<ReturnableResult> {
  if (!items.length) return { ok: true }
  const ids = items.map((i) => i.id)

  // Jooksvad loendurid rea kohta (max version = kehtiv seis).
  const { rows: counters } = await c.query<{
    item_id: string
    fulfilled: string | null
    requested: string | null
    received: string | null
    title: string | null
  }>(
    `SELECT DISTINCT ON (oi.item_id)
            oi.item_id,
            oi.fulfilled_quantity        AS fulfilled,
            oi.return_requested_quantity AS requested,
            oi.return_received_quantity  AS received,
            li.title                     AS title
       FROM order_item oi
       LEFT JOIN order_line_item li ON li.id = oi.item_id
      WHERE oi.order_id = $1 AND oi.item_id = ANY($2)
      ORDER BY oi.item_id, oi.version DESC`,
    [orderId, ids]
  )
  const byId = new Map(counters.map((r) => [r.item_id, r]))

  for (const want of items) {
    const row = byId.get(want.id)
    // Rida pole tellimuses / pole väljastatud → ei saa tagastada.
    if (!row) {
      return { ok: false, error: "Valitud toodet ei leitud selle tellimuse väljastatud ridadelt." }
    }
    const fulfilled = Number(row.fulfilled ?? 0)
    const requested = Number(row.requested ?? 0)
    const received = Number(row.received ?? 0)
    const available = fulfilled - requested - received
    const title = (row.title || "").trim()
    const titleSuffix = title ? ` real „${title.length > 60 ? title.slice(0, 57) + "…" : title}"` : ""

    if (want.quantity > available) {
      // Leia olemasolev AKTIIVNE (mitte-tühistatud) tagastus, mis seda rida juba sisaldab.
      const { rows: active } = await c.query<{ display_id: number | null }>(
        `SELECT r.display_id
           FROM return r
           JOIN return_item ri ON ri.return_id = r.id
          WHERE r.order_id = $1 AND ri.item_id = $2 AND r.canceled_at IS NULL
          ORDER BY r.display_id DESC NULLS LAST
          LIMIT 1`,
        [orderId, want.id]
      )
      const existing = active[0]?.display_id

      if (available <= 0) {
        if (existing != null) {
          return {
            ok: false,
            error: `See toode on juba tagastuses #${existing}${titleSuffix} — uut tagastust sellele reale luua ei saa.`,
          }
        }
        return {
          ok: false,
          error: `See toode on juba tagastatud täies koguses${titleSuffix} — uut tagastust luua ei saa.`,
        }
      }
      // Osaliselt saadaval, aga soovitud liiga palju.
      const existingNote = existing != null ? ` (toode on juba tagastuses #${existing})` : ""
      return {
        ok: false,
        error: `Tagastatav kogus (${want.quantity}) ületab saadaoleva koguse (${available})${titleSuffix}${existingNote}.`,
      }
    }
  }
  return { ok: true }
}

export interface ReturnActiveResult {
  active: boolean
  status?: string | null
  displayId?: number | null
  error?: string // eestikeelne
}

/**
 * Kontrollib, kas tagastus on TÜHISTATUD. Tühistatud → toimingud (review/receive/refund) keelatud.
 * Read-only.
 */
export async function assertReturnActive(c: Client, returnId: string): Promise<ReturnActiveResult> {
  const { rows } = await c.query<{ status: string | null; canceled_at: string | null; display_id: number | null }>(
    `SELECT status, canceled_at, display_id FROM return WHERE id = $1`,
    [returnId]
  )
  if (!rows.length) {
    return { active: false, error: "Tagastust ei leitud." }
  }
  const r = rows[0]
  const canceled = r.canceled_at != null || r.status === "canceled"
  if (canceled) {
    return {
      active: false,
      status: r.status,
      displayId: r.display_id,
      error: `Tagastus #${r.display_id ?? "?"} on tühistatud — toiming pole võimalik.`,
    }
  }
  return { active: true, status: r.status, displayId: r.display_id }
}

export interface ReturnReceivedResult {
  received: boolean
  receivedAt?: string | null
  displayId?: number | null
  error?: string // eestikeelne
}

/**
 * Kontrollib, kas tagastus on SAABUNUKS märgitud (received_at ei ole NULL). Järjekorra-värav
 * (Tarmo 2026-12-22, #49/#9 intsident): otsust (Vastab / Ei vasta / kauba saatus) EGA raha-tagastust
 * EI TOHI teha enne, kui kaup on vastu võetud. Read-only.
 *
 * JUUR: UI otsusenupud ei olnud received-väravaga → "Vastab" oli klikitav enne saabumist (#9).
 * Kaitse sügavuti: UI peidab nupu + see server-värav annab puhta eestikeelse 409 + DB-trigger
 * (migratsioon 020) on viimane kaitse ka Medusa /app-i kaudu.
 */
export async function assertReturnReceived(c: Client, returnId: string): Promise<ReturnReceivedResult> {
  const { rows } = await c.query<{ received_at: string | null; display_id: number | null }>(
    `SELECT received_at, display_id FROM return WHERE id = $1`,
    [returnId]
  )
  if (!rows.length) {
    return { received: false, error: "Tagastust ei leitud." }
  }
  const r = rows[0]
  if (r.received_at == null) {
    return {
      received: false,
      receivedAt: null,
      displayId: r.display_id,
      error: `Tagastus #${r.display_id ?? "?"} pole veel saabunuks märgitud — märgi kaup kõigepealt saabunuks, seejärel saad otsustada (Vastab / Ei vasta / kauba saatus).`,
    }
  }
  return { received: true, receivedAt: r.received_at, displayId: r.display_id }
}

/** Tõlgib tuntud toored Medusa-veateated eesti keelde (viimane kaitse, kui värav vahele jääks). */
export function estonianMedusaError(raw: string): string {
  const s = raw || ""
  if (/Cannot request to return more items than what was fulfilled/i.test(s))
    return "Tagastatav kogus ületab väljastatud koguse — see toode on tõenäoliselt juba tagastuses."
  if (/existing active order change/i.test(s))
    return "Tellimusel on juba pooleliolev muudatus — värskenda leht ja proovi uuesti."
  if (/has already been received/i.test(s))
    return "See tagastus on juba vastu võetud."
  return s
}
