/**
 * /admin/xl-return-review — B.6 samm 2: tagastuse ülevaatuse linnukesed (vastab/seisukord).
 *
 * GET  ?order_id=<id>            → { ok, reviews: { [return_id]: {matches,condition_ok,note,reviewed_by,reviewed_at} } }
 * GET  ?return_ids=a,b,c         → sama, konkreetsete tagastuste kohta
 * POST { return_id, order_id?, matches?, condition_ok?, note? }  → upsert üks tagastus
 *
 * "saabus" EI ole siin — see on Medusa native return.received_at (kreeditarve käivitub sellest).
 * Siin on AINULT admin-hinnangu lipud. Samm 3 (auto-refund) loeb `matches=true` siit.
 *
 * Auth: teenuskonto (actor_id). Kirjutamine logitakse storefront-proxy's (logAction, B.5).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import {
  isDispositionCode,
  isOutletConditionCode,
  DISPOSITIONS_REQUIRING_CONDITION,
  type DispositionCode,
} from "../../../lib/return-taxonomy.js"
import { assertReturnActive, assertReturnReceived } from "../../../lib/return-guards.js"

const REVIEW_COLS =
  "return_id, order_id, matches, condition_ok, note, reviewed_by, reviewed_role, reviewed_at, " +
  "disposition, disposition_condition, disposition_detail, disposition_by, disposition_at, disposition_done"

// Tagastuse PÕHJUS (kliendi/admin vorm salvestab xl_return_reason) — kuvamiseks XL Adminis.
const REASON_COLS =
  "return_id, reason_code, reason_detail, customer_note, channel, customer_email, consent_withdrawal, created_at"

function makeClient(): Client {
  if (process.env.DATABASE_URL) return new Client({ connectionString: process.env.DATABASE_URL })
  return new Client({
    host: process.env.PGHOST || "localhost",
    port: Number(process.env.PGPORT) || 5435,
    user: process.env.PGUSER || "xlmarket",
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || "xlmarket",
  })
}

async function withPg<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = makeClient()
  await c.connect()
  try {
    return await fn(c)
  } finally {
    await c.end()
  }
}

export async function GET(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const orderId = String(req.query?.order_id ?? "").trim()
  const returnIds = String(req.query?.return_ids ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
  if (!orderId && !returnIds.length) {
    res.json({ ok: true, reviews: {} })
    return
  }
  try {
    const { rows, reasonRows, photoRows } = await withPg(async (c) => {
      if (returnIds.length) {
        const [rev, rsn, pho] = await Promise.all([
          c.query(`SELECT ${REVIEW_COLS} FROM xl_return_review WHERE return_id = ANY($1)`, [returnIds]),
          c.query(`SELECT ${REASON_COLS} FROM xl_return_reason WHERE return_id = ANY($1)`, [returnIds]),
          c.query(`SELECT return_id, count(*)::int AS n FROM xl_return_photo WHERE return_id = ANY($1) GROUP BY return_id`, [returnIds]),
        ])
        return { rows: rev.rows, reasonRows: rsn.rows, photoRows: pho.rows }
      }
      const [rev, rsn, pho] = await Promise.all([
        c.query(`SELECT ${REVIEW_COLS} FROM xl_return_review WHERE order_id = $1`, [orderId]),
        c.query(`SELECT ${REASON_COLS} FROM xl_return_reason WHERE order_id = $1`, [orderId]),
        c.query(`SELECT return_id, count(*)::int AS n FROM xl_return_photo WHERE order_id = $1 GROUP BY return_id`, [orderId]),
      ])
      return { rows: rev.rows, reasonRows: rsn.rows, photoRows: pho.rows }
    })
    const reviews: Record<string, unknown> = {}
    for (const r of rows as any[]) reviews[r.return_id] = r
    const reasons: Record<string, unknown> = {}
    for (const r of reasonRows as any[]) reasons[r.return_id] = r
    // Foto-loendus (ilma signeeritud URL-ita — PII-lugemist EI logita siin; URL tuleb alles "Vaata" nupust).
    const photo_counts: Record<string, number> = {}
    for (const r of photoRows as any[]) photo_counts[r.return_id] = Number(r.n) || 0
    res.json({ ok: true, reviews, reasons, photo_counts })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "read failed" })
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const body = (req.body || {}) as {
    return_id?: string
    order_id?: string
    matches?: boolean | null
    condition_ok?: boolean | null
    note?: string | null
    reviewed_by?: string | null
    reviewed_role?: string | null
    disposition?: string | null
    disposition_condition?: string | null
    disposition_detail?: string | null
  }
  const returnId = String(body.return_id ?? "").trim()
  if (!returnId) {
    res.status(400).json({ ok: false, error: "return_id required" })
    return
  }
  const matches = body.matches === true ? true : body.matches === false ? false : null
  const condition = body.condition_ok === true ? true : body.condition_ok === false ? false : null
  const note = body.note != null ? String(body.note).slice(0, 2000) : null
  const by = body.reviewed_by ? String(body.reviewed_by).slice(0, 320) : null
  const role = body.reviewed_role ? String(body.reviewed_role).slice(0, 32) : null
  const orderId = body.order_id ? String(body.order_id) : null

  // Kauba-saatus (part 3): valideeri koodid SSoT vastu.
  let disposition: DispositionCode | null = null
  let dispCondition: string | null = null
  let dispDetail: string | null = null
  if (body.disposition != null && String(body.disposition).trim() !== "") {
    if (!isDispositionCode(body.disposition)) {
      res.status(400).json({ ok: false, error: `Tundmatu kauba-saatus: ${body.disposition}` })
      return
    }
    disposition = body.disposition
    if (DISPOSITIONS_REQUIRING_CONDITION.has(disposition)) {
      if (!isOutletConditionCode(body.disposition_condition)) {
        res.status(400).json({ ok: false, error: "Outlet nõuab seisukorda (avatud_pakend|rikutud_pakend|kasutatud|kahjustatud)" })
        return
      }
      dispCondition = body.disposition_condition as string
    }
    dispDetail = body.disposition_detail != null ? String(body.disposition_detail).slice(0, 2000) : null
  }

  try {
    const row = await withPg(async (c) => {
      // 🛡 TÜHISTATUD-TAGASTUSE VÄRAV (2026-12-21, #49/#10 intsident): tühistatud tagastusel
      //   EI tohi ülevaatust (Saabus/Vastab/seisukord/saatus) salvestada. (Juur: tühistatud #10
      //   näitas UI-s aktiivseid nuppe → Saabus+Vastab klõbiti → review salvestus tühistatud tagastusele.)
      //   DB-trigger xl_return_review peal on viimane kaitse; see annab puhta eestikeelse 409.
      const active = await assertReturnActive(c, returnId)
      if (!active.active) {
        const err = new Error(active.error || "Tagastus pole aktiivne") as any
        err.__xlStatus = 409
        throw err
      }
      // 🚦 JÄRJEKORRA-VÄRAV (Tarmo 2026-12-22, #49/#9): OTSUST (Vastab/Ei vasta = matches, või kauba
      //   saatus = disposition) EI tohi salvestada enne, kui tagastus on SAABUNUKS märgitud. Puhas
      //   seisukord/märkus (condition_ok/note) ilma otsuseta on lubatud. JUUR: #9 sai "Vastab" +
      //   kreeditarve enne saabumist, sest UI/server ei väravanud otsust received-seisu vastu.
      const settingDecision = matches !== null || disposition !== null
      if (settingDecision) {
        const recv = await assertReturnReceived(c, returnId)
        if (!recv.received) {
          const err = new Error(recv.error || "Tagastus pole veel saabunuks märgitud") as any
          err.__xlStatus = 409
          throw err
        }
      }
      // COALESCE: ainult esitatud väljad muutuvad (NULL jätab vana alles) — v.a. selge false.
      // $8 disposition: kui NULL → ei puutu; kui esitatud → sea + disposition_at=now + done=false (tööjärjekord ootel).
      const { rows } = await c.query(
        `INSERT INTO xl_return_review
           (return_id, order_id, matches, condition_ok, note, reviewed_by, reviewed_role,
            disposition, disposition_condition, disposition_detail, disposition_by, disposition_at, disposition_done,
            reviewed_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,
            $8::text,$9::text,$10::text, CASE WHEN $8::text IS NULL THEN NULL ELSE $6 END, CASE WHEN $8::text IS NULL THEN NULL ELSE now() END,
            CASE WHEN $8 IS NULL THEN false ELSE false END,
            now(), now())
         ON CONFLICT (return_id) DO UPDATE SET
           order_id      = COALESCE(EXCLUDED.order_id, xl_return_review.order_id),
           matches       = CASE WHEN $3 IS NULL THEN xl_return_review.matches ELSE $3 END,
           condition_ok  = CASE WHEN $4 IS NULL THEN xl_return_review.condition_ok ELSE $4 END,
           note          = CASE WHEN $5 IS NULL THEN xl_return_review.note ELSE $5 END,
           reviewed_by   = COALESCE(EXCLUDED.reviewed_by, xl_return_review.reviewed_by),
           reviewed_role = COALESCE(EXCLUDED.reviewed_role, xl_return_review.reviewed_role),
           disposition           = CASE WHEN $8 IS NULL THEN xl_return_review.disposition ELSE $8 END,
           disposition_condition = CASE WHEN $8 IS NULL THEN xl_return_review.disposition_condition ELSE $9 END,
           disposition_detail    = CASE WHEN $8 IS NULL THEN xl_return_review.disposition_detail ELSE $10 END,
           disposition_by        = CASE WHEN $8 IS NULL THEN xl_return_review.disposition_by ELSE $6 END,
           disposition_at        = CASE WHEN $8 IS NULL THEN xl_return_review.disposition_at ELSE now() END,
           -- uus dispositsioon → tööjärjekord uuesti ootele (done=false)
           disposition_done      = CASE WHEN $8 IS NULL THEN xl_return_review.disposition_done ELSE false END,
           reviewed_at   = now(),
           updated_at    = now()
         RETURNING ${REVIEW_COLS}`,
        [returnId, orderId, matches, condition, note, by, role, disposition, dispCondition, dispDetail]
      )
      return rows[0]
    })
    res.json({ ok: true, review: row })
  } catch (e) {
    const status = (e as any)?.__xlStatus === 409 ? 409 : 500
    res.status(status).json({ ok: false, error: e instanceof Error ? e.message : "write failed" })
  }
}
