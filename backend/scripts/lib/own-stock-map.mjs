// own-stock-map.mjs — oma-lao kaart sku→qty sünk-skriptidele (Järk 2c).
//
// ÜKS allikas (HARD #5): nii sync-medusa-inventory.mjs (Medusa stocked_quantity) KUI
// index-meilisearch.mjs (Meili in_stock) laevad SAMA kaardi → saadavus EI lahkne.
// qty_on_hand > 0 read xl_stock_cost-ist; summeeritud sku kaupa (üle lokatsioonide).
// Tabel puudub (enne migratsiooni 036) või viga → tühi kaart (fail-safe: endine käitumine).

/**
 * @param {import('pg').Client} client  ÜHENDATUD pg klient
 * @returns {Promise<Map<string, number>>} sku → qty_on_hand (>0)
 */
export async function loadOwnStockMap(client) {
  const m = new Map()
  try {
    const { rows } = await client.query(
      `SELECT sku, SUM(qty_on_hand) AS qty
         FROM xl_stock_cost
        WHERE sku IS NOT NULL AND qty_on_hand > 0
        GROUP BY sku`
    )
    for (const r of rows) {
      const q = Math.max(0, Math.floor(Number(r.qty)))
      if (q > 0) m.set(String(r.sku).trim(), q)
    }
  } catch (e) {
    // relation does not exist (vana baas) vms → tühi kaart, ownQty=0 → endine käitumine.
    if (!/relation .*xl_stock_cost.* does not exist/i.test(e?.message || "")) {
      console.warn(`⚠️ own-stock-map: ${e?.message || e} → tühi kaart (fail-safe)`)
    }
  }
  return m
}
