// "Teata, kui saabub" (Moodul 10) DB-kiht. Ise­seisev pg-klient (sama DATABASE_URL SSoT).
// HARD #5: PUHTAD abifunktsioonid (email/ip/ua normaliseerimine, honeypot, rate-limit) tulevad
// uudiskirja-moodulist (SSoT — üks transform, mitu kutsujat), MITTE dubleeritud.
import { Client } from "pg"
import { makePgClient } from "../newsletter/db"
import { normalizeEmail, normalizeLocale, normalizeIp, normalizeUa } from "../newsletter/logic"

export { makePgClient }

export interface StockNotifyRow {
  id: string
  product_id: string
  handle: string | null
  email: string
  locale: string
  created_at: string
  notified_at: string | null
  ip: string | null
  ua: string | null
}

async function withClient<T>(client: Client | undefined, fn: (c: Client) => Promise<T>): Promise<T> {
  if (client) return fn(client)
  const c = makePgClient()
  await c.connect()
  try {
    return await fn(c)
  } finally {
    await c.end()
  }
}

export interface StockNotifyInput {
  productId: string
  handle?: string | null
  email: string
  locale?: string
  xff?: string | null
  ip?: string | null
  userAgent?: string | null
}

// Salvesta soovi-rida. Idempotentne OOTEL-real (osaline unikaalindeks product_id+lower(email)
// WHERE notified_at IS NULL): kui ootel-rida juba olemas → EI loo duplikaati (ON CONFLICT DO NOTHING).
// Tagastab true = uus rida loodi (või olemas), alati "edu" (route vastus on geneeriline).
export async function recordStockNotify(input: StockNotifyInput, client?: Client): Promise<boolean> {
  const productId = String(input.productId || "").slice(0, 200)
  const handle = input.handle ? String(input.handle).slice(0, 300) : null
  const email = normalizeEmail(input.email)
  const locale = normalizeLocale(input.locale)
  const ip = normalizeIp(input.xff ?? undefined, input.ip ?? undefined)
  const ua = normalizeUa(input.userAgent ?? undefined)
  if (!productId || !email) return false
  return withClient(client, async (c) => {
    await c.query(
      `INSERT INTO xl_stock_notify (product_id, handle, email, locale, ip, ua)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (product_id, lower(email)) WHERE notified_at IS NULL DO NOTHING`,
      [productId, handle, email, locale, ip, ua]
    )
    return true
  })
}

// Kõik ootel-read (notified_at IS NULL). Job ristab need Meili in_stock=true vastu.
export async function findPending(client?: Client): Promise<StockNotifyRow[]> {
  return withClient(client, async (c) => {
    const r = await c.query<StockNotifyRow>(
      `SELECT id::text AS id, product_id, handle, email, locale,
              created_at, notified_at, ip, ua
         FROM xl_stock_notify
        WHERE notified_at IS NULL
        ORDER BY created_at ASC
        LIMIT 5000`
    )
    return r.rows
  })
}

// Märgi rida teavitatuks (anti-spämm: ei kordu). AINULT kui kiri päriselt saadeti (sent=true).
export async function markNotified(id: string, client?: Client): Promise<void> {
  await withClient(client, async (c) => {
    await c.query(`UPDATE xl_stock_notify SET notified_at = now() WHERE id = $1::bigint AND notified_at IS NULL`, [id])
  })
}

// Tootenimed (kirja jaoks): id → {title_en, title_et}. ET-kirjas eelista title_et (sama kui
// storefront getProductTitle). Loeb Medusa `product` tabelist (title + metadata->>'title_et').
export async function getProductTitles(
  ids: string[],
  client?: Client
): Promise<Map<string, { title: string; title_et: string | null }>> {
  const out = new Map<string, { title: string; title_et: string | null }>()
  if (!ids.length) return out
  return withClient(client, async (c) => {
    const r = await c.query<{ id: string; title: string | null; title_et: string | null }>(
      `SELECT id, title, metadata->>'title_et' AS title_et FROM product WHERE id = ANY($1::text[])`,
      [ids]
    )
    for (const row of r.rows) out.set(row.id, { title: row.title ?? "", title_et: row.title_et })
    return out
  })
}

// Retentsioon: kustuta ammu-teavitatud read (60p). Hoiab tabeli väikesena. Job kutsub perioodiliselt.
export async function cleanupNotified(client?: Client): Promise<number> {
  return withClient(client, async (c) => {
    const r = await c.query(
      `DELETE FROM xl_stock_notify WHERE notified_at IS NOT NULL AND notified_at < (now() - interval '60 days')`
    )
    return r.rowCount ?? 0
  })
}
