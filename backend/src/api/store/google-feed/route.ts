import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { createReadStream, existsSync, statSync } from "node:fs"

// GET /store/google-feed — serveerib /data/google-feed.xml (medusa /data volume — püsib recreate'il).
// Faili genereerib öine import-pipeline [7.8] hostil + docker cp → /data/google-feed.xml.
// Storefront proxy (app/feeds/google-feed.xml) lisab publishable-key ja annab avaliku URL-i
// (staging.xlmarket.ee/feeds/google-feed.xml → prod xlmarket.ee/feeds/google-feed.xml).
//
// Fail puudub (pipeline pole veel jooksnud) → 503, et Google retry'ks, MITTE 200-tühi.
const FEED_PATH = process.env.GOOGLE_FEED_PATH || "/data/google-feed.xml"

export const GET = async (_req: MedusaRequest, res: MedusaResponse) => {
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
