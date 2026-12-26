import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { createReadStream, existsSync, statSync } from "node:fs"

// GET /store/osta-feed — serveerib /data/osta-ee.xml (medusa /data volume — püsib recreate'il).
// Faili genereerib öine import-pipeline hostil + docker cp → /data/osta-ee.xml.
// Storefront proxy (app/feeds/osta-ee.xml) lisab publishable-key ja annab avaliku URL-i.
// Fail puudub (pipeline pole veel jooksnud) → 503 (osta.ee retry'b), MITTE 200-tühi.
const FEED_PATH = process.env.OSTA_FEED_PATH || "/data/osta-ee.xml"

export const GET = async (_req: MedusaRequest, res: MedusaResponse) => {
  if (!existsSync(FEED_PATH)) {
    res.status(503).json({ error: "feed_not_ready", message: "osta.ee feed pole veel genereeritud (öine pipeline)." })
    return
  }
  const { size, mtime } = statSync(FEED_PATH)
  res.setHeader("Content-Type", "application/xml; charset=utf-8")
  res.setHeader("Content-Length", String(size))
  res.setHeader("Last-Modified", mtime.toUTCString())
  res.setHeader("Cache-Control", "public, max-age=3600")
  createReadStream(FEED_PATH).pipe(res)
}
