import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { createReadStream, existsSync, statSync } from "node:fs"

// GET /store/google-feed[?locale=en|ru] — serveerib /data/google-feed[-LOCALE].xml (medusa /data
// volume — püsib recreate'il). Faili genereerib öine import-pipeline [7.8] hostil + docker cp.
// Storefront proxy (app/feeds/google-feed.xml = ET · app/feeds/[file] = muu keel) lisab
// publishable-key ja annab avaliku URL-i.
//
// LOCALE (Tarmo 2027-01-01, HARD RULE #14): locale-query valib faili. ET = legacy nimi
// (google-feed.xml, tagasiühilduv), muu keel = -LOCALE suffiks. Uus keel = 0 koodimuudatust
// (FEED_PATH_BY_LOCALE katab ru juba). Tundmatu/puuduv locale → et.
// Fail puudub (pipeline pole veel jooksnud) → 503, et Google retry'ks, MITTE 200-tühi.
const ET_PATH = process.env.GOOGLE_FEED_PATH || "/data/google-feed.xml"
const FEED_PATH_BY_LOCALE: Record<string, string> = {
  et: ET_PATH,
  en: "/data/google-feed-en.xml",
  ru: "/data/google-feed-ru.xml",
}

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const locale = String(req.query.locale || "et").toLowerCase()
  const FEED_PATH = FEED_PATH_BY_LOCALE[locale] || ET_PATH
  if (!existsSync(FEED_PATH)) {
    res.status(503).json({ error: "feed_not_ready", message: "Google feed pole veel genereeritud (öine pipeline [7.8])." })
    return
  }
  const { size, mtime } = statSync(FEED_PATH)
  res.setHeader("Content-Type", "application/xml; charset=utf-8")
  res.setHeader("Content-Length", String(size))
  res.setHeader("Last-Modified", mtime.toUTCString())
  res.setHeader("Cache-Control", "public, max-age=3600")
  createReadStream(FEED_PATH).pipe(res)
}
