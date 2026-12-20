import { makePgClient } from "../modules/cms/db.js"
import { invoiceSeriesEnabled } from "./invoice-number.js"

// KREEDITARVE-NUMBER XL-KR-AAAA-NNNNN (järjestikune, lünkadeta, per-aasta) — Tarmo A3 task 4.
// ERALDI seeria arvest (invoice-number.ts): oma loendur + oma mapping-tabel. Peegeldab täpselt
// arve-numbri loogikat (sama lünkadeta + idempotent garantii), AGA võti = RETURN_ID, mitte order_id:
//   üks tellimus võib saada MITU osalist tagastust → MITU kreeditarvet → iga tagastus (return) = oma
//   kreeditarve-number. return_id-põhine mapping tagab idempotentsuse (sama return.received_at kordub
//   → SAMA number, EI topelt-allokeeri, EI jäta lünka).
//
// LÜNKADETA + IDEMPOTENT (sama seaduse-nõue mis arvel):
//   - `credit_note_number` tabel (return_id → number) = TÕE-ALLIKAS; kordus → SAMA number.
//   - `credit_note_number_counter` (per-aasta last_seq) kasvab atomaarselt ON CONFLICT ... +1 →
//     rea-lukk serialiseerib samaaegsed allokeerimised → lünkadeta.
//   - Loendur-samm + mapping-insert ÜHES transaktsioonis.
//
// Lipp: SAMA `INVOICE_SERIES_ENABLED` mis arvel (seaduse-numbrid lähevad korraga sisse — ei saa olla
//   päris-arved + fallback-kreeditarved). VÄLJAS → kreeditarve kasutab fallback-viidet (KR-#<return>).

const PAD = 5

function prefix(): string {
  return `${(process.env.INVOICE_SERIES_PREFIX || "XL").trim()}-KR`
}

// Sama lipp mis arvel — kreeditarve-seeria käib arve-seeriaga kaasas.
export function creditNoteSeriesEnabled(): boolean {
  return invoiceSeriesEnabled()
}

function fmt(year: number, seq: number): string {
  return `${prefix()}-${year}-${String(seq).padStart(PAD, "0")}`
}

// Loendur-võti PREFIKSI-põhine (`${prefix}-${aasta}`, nt XL-TEST-KR-2026 vs XL-KR-2026) —
// staging-test-seeria ja päris-seeria on SÕLTUMATUD; päris algab cutover'il 00001-st.
function seriesKey(year: number): string {
  return `${prefix()}-${year}`
}

type PgClient = ReturnType<typeof makePgClient>

let schemaReady = false
async function ensureSchema(client: PgClient): Promise<void> {
  if (schemaReady) return
  await client.query(`
    CREATE TABLE IF NOT EXISTS credit_note_number_counter (
      series_key text PRIMARY KEY,
      last_seq   int NOT NULL
    )`)
  await client.query(`
    CREATE TABLE IF NOT EXISTS credit_note_number (
      return_id   text PRIMARY KEY,
      number      text NOT NULL UNIQUE,
      series_year int NOT NULL,
      seq         int NOT NULL,
      order_id    text,
      issued_at   timestamptz NOT NULL DEFAULT NOW()
    )`)
  schemaReady = true
}

/**
 * Allokeeri (või tagasta olemasolev) kreeditarve-number tagastusele. Idempotent + lünkadeta.
 * Võti = returnId (üks tellimus → mitu osalist tagastust → mitu kreeditarvet). `issuedAt` määrab
 * aasta-seeria (vaikimisi praegu). Kutsutakse AINULT kui creditNoteSeriesEnabled().
 */
export async function allocateCreditNoteNumber(
  returnId: string,
  orderId?: string,
  issuedAt?: Date
): Promise<{ number: string; isNew: boolean }> {
  const year = (issuedAt || new Date()).getUTCFullYear()
  const client = makePgClient()
  try {
    await client.connect()
    await ensureSchema(client)
    await client.query("BEGIN")

    // Idempotent: juba allokeeritud sellele tagastusele? → tagasta sama (isNew=false → kutsuja EI saada
    // kreeditarvet uuesti; see on kreeditarve-saatmise idempotentsuse TÕE-ALLIKAS).
    const existing = await client.query<{ number: string }>(
      "SELECT number FROM credit_note_number WHERE return_id = $1",
      [returnId]
    )
    if (existing.rows[0]) {
      await client.query("COMMIT")
      return { number: existing.rows[0].number, isNew: false }
    }

    // Atomaarne per-SEERIA (prefiks+aasta) loendur (+1 rea-luku all → lünkadeta ka samaaegsel tagastusel).
    const seqRes = await client.query<{ last_seq: number }>(
      `INSERT INTO credit_note_number_counter (series_key, last_seq)
       VALUES ($1, 1)
       ON CONFLICT (series_key) DO UPDATE SET last_seq = credit_note_number_counter.last_seq + 1
       RETURNING last_seq`,
      [seriesKey(year)]
    )
    const seq = seqRes.rows[0].last_seq
    const number = fmt(year, seq)

    await client.query(
      "INSERT INTO credit_note_number (return_id, number, series_year, seq, order_id) VALUES ($1, $2, $3, $4, $5)",
      [returnId, number, year, seq, orderId || null]
    )

    await client.query("COMMIT")
    return { number, isNew: true }
  } catch (err) {
    try {
      await client.query("ROLLBACK")
    } catch {
      /* ignore */
    }
    throw err
  } finally {
    await client.end()
  }
}
