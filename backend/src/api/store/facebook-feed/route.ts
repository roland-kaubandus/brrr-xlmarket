import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { createReadStream, existsSync, statSync } from "node:fs"

// GET /store/facebook-feed — serveerib /data/facebook-feed.xml (medusa /data volume — püsib recreate'il).
// Faili genereerib öine import-pipeline hostil + docker cp → /data/facebook-feed.xml.
// Storefront proxy (app/feeds/facebook-feed.xml) lisab publishable-key ja annab avaliku URL-i.
// Fail puudub (pipeline pole veel jooksnud) → 503 (Meta retry'b), MITTE 200-tühi.
const FEED_PATH = process.env.FACEBOOK_FEED_PATH || "/data/facebook-feed.xml"

export const GET = async (_req: MedusaRequest, res: MedusaResponse) => {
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
