/**
 * GET /store/xl-own-stock?skus=SKU1,SKU2,... (või ?sku=SKU) — ELUS OMA-LAO KOGUS SKU järgi.
 *
 * Miks oma route: tooteleht peab teadma OMA-LAO kogust (xl_stock_cost, qty_on_hand>0), et
 *   (a) näidata "Meie laost" + lühemat tarneaega,
 *   (e) hoida toode müügis ka siis, kui VEVOR feed lõpetab (own>0 → saadaval),
 *   (c) blokeerida oversell (korvi-värav loeb sama elusa koguse).
 * Medusa natiivne inventory EI kõlba (feed-toodetel dummy 100 = split-brain) → loe OMA laost.
 *
 * SSoT: ownStockBySku (backend/src/lib/own-stock.ts) — sama funktsioon, mida kasutab
 *   order-stock (müük) ja xl-shipping-options (saadetiste jaotus). Üks allikas, mitu kutsujat
 *   (HARD RULE #5). Bränd-/tarnija-AGNOSTILINE: ei vaata tarnijat, ainult SKU oma-laoseisu.
 *
 * HARD RULE #6 ohutu vaikimisi: viga / oma ladu puudub → tagasta tühi map (0 oma laoseisu) →
 *   kutsuja käitub nagu feed-toode (dropship), EI eelda vääralt laoseisu. Fail-open, ei murra lehte.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Client } from "pg"
import { ownStockBySku } from "../../../lib/own-stock.js"
import { activeWarehouseLocationId } from "../../../lib/site-profile.js"

export async function GET(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  const raw = (req.query.skus ?? req.query.sku ?? "") as string
  const skus = String(raw)
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .slice(0, 200) // kaitse: max 200 SKU-d korraga

  const stock: Record<string, number> = {}
  if (skus.length === 0) {
    res.json({ stock })
    return
  }

  const locationId = activeWarehouseLocationId()
  if (!locationId) {
    // Oma ladu puudub selles profiilis → kõik 0 (fail-open, feed-käitumine).
    res.json({ stock })
    return
  }

  const client = new Client({ connectionString: process.env.DATABASE_URL })
  try {
    await client.connect()
    for (const sku of skus) {
      try {
        const { qty } = await ownStockBySku(client, sku, locationId)
        if (qty > 0) stock[sku] = qty
      } catch {
        // üksik SKU viga → jäta vahele (fail-open), ära katkesta kogu vastust
      }
    }
  } catch {
    // DB maas → tühi map (ohutu vaikimisi: käitub nagu dropship)
  } finally {
    try {
      await client.end()
    } catch {
      /* ignore */
    }
  }

  res.json({ stock })
}
