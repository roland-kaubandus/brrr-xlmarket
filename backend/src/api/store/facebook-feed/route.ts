import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { createReadStream, existsSync, statSync } from "node:fs"

// GET /store/facebook-feed[?locale=en|ru] — serveerib /data/facebook-feed[-LOCALE].xml (medusa /data
// volume — püsib recreate'il). Faili genereerib öine import-pipeline hostil + docker cp.
// Storefront proxy (app/feeds/facebook-feed.xml = ET · app/feeds/[file] = muu keel) lisab
// publishable-key ja annab avaliku URL-i.
// LOCALE (Tarmo 2027-01-01, HARD RULE #14): ET = legacy nimi, muu keel = -LOCALE suffiks. Uus keel
// = 0 koodimuudatust (ru juba kaetud). Tundmatu/puuduv locale → et. Fail puudub → 503 (Meta retry'b).
const ET_PATH = process.env.FACEBOOK_FEED_PATH || "/data/facebook-feed.xml"
const FEED_PATH_BY_LOCALE: Record<string, string> = {
  et: ET_PATH,
  en: "/data/facebook-feed-en.xml",
  ru: "/data/facebook-feed-ru.xml",
}

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const locale = String(req.query.locale || "et").toLowerCase()
  const FEED_PATH = FEED_PATH_BY_LOCALE[locale] || ET_PATH
  if (!existsSync(FEED_PATH)) {
    res.status(503).json({ error: "feed_not_ready", message: "Meta/Facebook feed pole veel genereeritud (öine pipeline)." })
    return
  }
  const { size, mtime } = statSync(FEED_PATH)
  res.setHeader("Content-Type", "application/xml; charset=utf-8")
  res.setHeader("Content-Length", String(size))
  res.setHeader("Last-Modified", mtime.toUTCString())
  res.setHeader("Cache-Control", "public, max-age=3600")
  createReadStream(FEED_PATH).pipe(res)
}
