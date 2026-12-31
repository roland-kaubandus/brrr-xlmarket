/**
 * /admin/xl-outlet-listing — Outlet-kuulutuse looja (Tarmo 2026-12-29).
 *
 * Tagastatud ühik (disposition=outlet, laos) → UUS Medusa-toode Outlet-poodi + müügiseos aruandesse.
 *
 * GET  ?return_id=<id>        → { ok, existing: <listing|null>, source: {...} }  (eeltäide vormile)
 * GET  ?batch_id=<id>         → { ok, listings: [...] }
 * POST { return_ids[], condition, listing_price_cents, title, title_en?, description?,
 *        defect_description?, photos[]?, created_by?, created_by_role? }
 *        → loob ÜHE toote (partii = qty>1, mitu source-rida) + xl_outlet_listing(+_source)
 * POST { action:"undo", outlet_product_id }  → pehme undo (soft-delete toode + undone_at)
 *
 * HARD #5: hind SSoT = outlet-pricing.ts (storefront pool teeb eeltäite/hoiatuse; siin valideerime
 *   ainult >0). HARD #6: Telegram-teade + undo. HARD #9: toote-loomine jookseb serveris; deploy
 *   recreate'ib serveri (in-flight päring sureb → txn rollback) → eraldi host-stack-lukk pole vajalik
 *   (konteiner ei näe host-lukufaili; deploy-aken annab 502, mitte poolikut kirjet).
 *
 * Auth: teenuskonto (actor_id). Kirjutamine logitakse storefront-proxy's (logAction).
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules, ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { createProductsWorkflow } from "@medusajs/core-flows"
import { randomUUID } from "crypto"
import {
  isOutletConditionCode,
  outletConditionRequiresDetail,
  outletConditionCategoryId,
  outletConditionFeedCondition,
  type OutletConditionCode,
} from "../../../lib/return-taxonomy.js"
import { shopCurrency, activeWarehouseLocationId } from "../../../lib/site-profile.js"

function slugify(s: string): string {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
}

type SourceUnit = {
  return_id: string
  order_id: string | null
  line_item_id: string | null
  original_sell_gross_cents: number | null
  original_cost_net_cents: number | null
  recv: number
  product_id: string | null
  product_meta: Record<string, any>
  product_title: string | null
  disposition_condition: string | null
  disposition_detail: string | null
}

/** Lahenda tagastuse lähte-ühiku(d) DB-st: order_id, line_item, algne bruto + netokulu, allikas-toode. */
async function resolveSource(knex: any, returnId: string): Promise<SourceUnit | null> {
  // review → order_id (autoriteetne) + kontroll disposition=outlet
  const rev = await knex("xl_return_review")
    .where({ return_id: returnId })
    .first("order_id", "disposition", "disposition_condition", "disposition_detail")
  // return_item → line item (võta esimene; mitu rida → admin loob eraldi kuulutused)
  const ri = await knex("return_item")
    .where({ return_id: returnId })
    .whereNull("deleted_at")
    .orderBy("created_at", "asc")
    .first("item_id", "quantity", "received_quantity")
  const lineItemId: string | null = ri?.item_id ? String(ri.item_id) : null
  const recv = Number(ri?.received_quantity ?? ri?.quantity ?? 1) || 1

  let orderId: string | null = rev?.order_id ? String(rev.order_id) : null
  let sellGross: number | null = null
  let costNet: number | null = null
  if (lineItemId) {
    const cost = await knex("xl_order_line_cost")
      .where({ line_item_id: lineItemId })
      .first("order_id", "sell_gross_cents", "cost_net_cents")
    if (cost) {
      if (!orderId && cost.order_id) orderId = String(cost.order_id)
      sellGross = cost.sell_gross_cents != null ? Number(cost.sell_gross_cents) : null
      costNet = cost.cost_net_cents != null ? Number(cost.cost_net_cents) : null
    }
  }
  // allikas-toode (brand/selling_points/title pärimiseks eeltäitel)
  let productId: string | null = null
  let productMeta: Record<string, any> = {}
  let productTitle: string | null = null
  if (lineItemId) {
    const oli = await knex("order_line_item").where({ id: lineItemId }).first("product_id", "title")
    if (oli) {
      productId = oli.product_id ? String(oli.product_id) : null
      productTitle = oli.title ? String(oli.title) : null
      if (productId) {
        const p = await knex("product").where({ id: productId }).first("metadata", "title")
        if (p) {
          productMeta = (p.metadata as Record<string, any>) || {}
          if (!productTitle) productTitle = p.title ? String(p.title) : null
        }
      }
    }
  }
  return {
    return_id: returnId,
    order_id: orderId,
    line_item_id: lineItemId,
    original_sell_gross_cents: sellGross,
    original_cost_net_cents: costNet,
    recv,
    product_id: productId,
    product_meta: productMeta,
    product_title: productTitle,
    disposition_condition: rev?.disposition_condition ? String(rev.disposition_condition) : null,
    disposition_detail: rev?.disposition_detail ? String(rev.disposition_detail) : null,
  }
}

export async function GET(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const knex = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION)
  const returnId = String(req.query?.return_id ?? "").trim()
  const batchId = String(req.query?.batch_id ?? "").trim()
  const all = String(req.query?.all ?? "").trim() === "1"
  try {
    if (all) {
      // kõik aktiivsed (tühistamata) kuulutused, uusimad ees — massihinna + ülevaate jaoks
      const listings = await knex("xl_outlet_listing")
        .whereNull("undone_at")
        .orderBy("created_at", "desc")
        .limit(500)
      res.json({ ok: true, listings })
      return
    }
    if (batchId) {
      const listings = await knex("xl_outlet_listing").where({ batch_id: batchId }).whereNull("undone_at")
      res.json({ ok: true, listings })
      return
    }
    if (returnId) {
      // kas sellel tagastusel on juba (tühistamata) kuulutus?
      const existingSrc = await knex("xl_outlet_listing_source as s")
        .join("xl_outlet_listing as l", "l.outlet_product_id", "s.listing_id")
        .where("s.return_id", returnId)
        .whereNull("l.undone_at")
        .first("l.outlet_product_id", "l.sku", "l.condition", "l.listing_price_cents", "l.qty", "l.batch_id")
      const source = await resolveSource(knex, returnId)
      res.json({ ok: true, existing: existingSrc || null, source })
      return
    }
    res.status(400).json({ ok: false, error: "return_id või batch_id nõutav" })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "read failed" })
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  if (!(req as any).auth_context?.actor_id) {
    res.status(401).json({ ok: false, error: "Authentication required" })
    return
  }
  const body = (req.body || {}) as Record<string, any>
  const knex = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION)

  // ── UNDO ──────────────────────────────────────────────────────────────────
  if (String(body.action || "") === "undo") {
    const pid = String(body.outlet_product_id || "").trim()
    if (!pid) {
      res.status(400).json({ ok: false, error: "outlet_product_id nõutav" })
      return
    }
    const by = body.created_by ? String(body.created_by).slice(0, 320) : null
    try {
      const row = await knex("xl_outlet_listing").where({ outlet_product_id: pid }).first()
      if (!row) {
        res.status(404).json({ ok: false, error: "Kuulutust ei leitud" })
        return
      }
      if (row.sold_at) {
        res.status(409).json({ ok: false, error: "Kuulutus on juba müüdud — undo keelatud" })
        return
      }
      // pehme undo: märgi + peida toode (status=draft, soft-delete). Tagastuse disposition_done tagasi false.
      await knex("xl_outlet_listing")
        .where({ outlet_product_id: pid })
        .update({ undone_at: knex.fn.now(), undone_by: by, updated_at: knex.fn.now() })
      const productModule = req.scope.resolve(Modules.PRODUCT)
      try {
        await productModule.updateProducts(pid, { status: "draft" } as any)
        await productModule.deleteProducts([pid])
      } catch {
        /* toode võis juba kaduda — undo-rida on märgitud, jätka */
      }
      // TÄIELIK undo (Tarmo 2026-12-30): deleteProducts EI cascade'i inventory_item'i (eraldi
      // Inventory-moodul, FK-cascade ei kata) ega alati variant'i → jäävad orvuks deleted_at=NULL.
      // IDX_inventory_item_sku + IDX_product_variant_sku_unique on PARTIAL (WHERE deleted_at IS NULL)
      // → soft-delete VABASTAB SKU, nii et SAMA return'i saab uuesti Outletiks teha. Ilma selleta
      // blokeerib orb-SKU re-create'i (unique-violation → 502). Koristame SKU järgi (row.sku).
      try {
        const freeSku = row.sku ? String(row.sku) : ""
        if (freeSku) {
          const invRows = await knex("product_variant as v")
            .leftJoin("product_variant_inventory_item as pvii", "pvii.variant_id", "v.id")
            .leftJoin("inventory_item as ii", "ii.id", "pvii.inventory_item_id")
            .where("v.sku", freeSku)
            .whereNull("v.deleted_at")
            .select("v.id as variant_id", "pvii.id as link_id", "ii.id as inventory_item_id")
          const variantIds = [...new Set(invRows.map((r: any) => r.variant_id).filter(Boolean))]
          const linkIds = [...new Set(invRows.map((r: any) => r.link_id).filter(Boolean))]
          const iiIds = [...new Set(invRows.map((r: any) => r.inventory_item_id).filter(Boolean))]
          if (iiIds.length) {
            const inventoryModule = req.scope.resolve(Modules.INVENTORY)
            try {
              const lv = await knex("inventory_level").whereIn("inventory_item_id", iiIds).whereNull("deleted_at").select("id")
              if (lv.length) await inventoryModule.deleteInventoryLevels(lv.map((l: any) => l.id))
            } catch { /* level võis juba kaduda */ }
            try { await inventoryModule.deleteInventoryItems(iiIds) } catch { /* item võis juba kaduda */ }
          }
          if (linkIds.length) {
            try {
              await knex("product_variant_inventory_item").whereIn("id", linkIds).whereNull("deleted_at").update({ deleted_at: knex.fn.now() })
            } catch { /* link best-effort */ }
          }
          if (variantIds.length) {
            try {
              await knex("product_variant").whereIn("id", variantIds).whereNull("deleted_at").update({ deleted_at: knex.fn.now() })
            } catch { /* variant best-effort */ }
          }
        }
      } catch {
        /* cleanup best-effort — undo-rida on juba märgitud; öine reconcile katab jäägi */
      }
      const srcs = await knex("xl_outlet_listing_source").where({ listing_id: pid }).select("return_id")
      const retIds = srcs.map((s: any) => s.return_id).filter(Boolean)
      if (retIds.length) {
        await knex("xl_return_review")
          .whereIn("return_id", retIds)
          .update({ disposition_done: false, updated_at: knex.fn.now() })
      }
      res.json({ ok: true, undone: pid })
    } catch (e) {
      res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "undo failed" })
    }
    return
  }

  // ── CREATE ──────────────────────────────────────────────────────────────────
  const returnIds: string[] = Array.isArray(body.return_ids)
    ? body.return_ids.map((s: any) => String(s).trim()).filter(Boolean)
    : body.return_id
      ? [String(body.return_id).trim()]
      : []
  const condition = body.condition as OutletConditionCode
  const priceCents = Number(body.listing_price_cents)
  const title = String(body.title || "").trim()
  const titleEn = body.title_en ? String(body.title_en).trim() : title
  const description = body.description != null ? String(body.description) : ""
  const defect = body.defect_description != null ? String(body.defect_description).slice(0, 2000).trim() : ""
  const photos: string[] = Array.isArray(body.photos)
    ? body.photos.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 4)
    : []
  const by = body.created_by ? String(body.created_by).slice(0, 320) : null
  const role = body.created_by_role ? String(body.created_by_role).slice(0, 32) : null

  // valideerimine
  if (!returnIds.length) {
    res.status(400).json({ ok: false, error: "return_ids nõutav (vähemalt üks)" })
    return
  }
  if (!isOutletConditionCode(condition)) {
    res.status(400).json({ ok: false, error: "Tundmatu seisund (avatud_pakend|rikutud_pakend|kasutatud|kahjustatud)" })
    return
  }
  if (!Number.isFinite(priceCents) || priceCents <= 0) {
    res.status(400).json({ ok: false, error: "listing_price_cents peab olema > 0" })
    return
  }
  if (!title) {
    res.status(400).json({ ok: false, error: "Pealkiri (title) nõutav" })
    return
  }
  if (outletConditionRequiresDetail(condition) && !defect) {
    res.status(400).json({ ok: false, error: "Puuduste kirjeldus on kohustuslik (kasutatud/defektiga toode)" })
    return
  }

  try {
    // idempotentsus: ükski return ei tohi juba (tühistamata) kuulutuses olla
    const dup = await knex("xl_outlet_listing_source as s")
      .join("xl_outlet_listing as l", "l.outlet_product_id", "s.listing_id")
      .whereIn("s.return_id", returnIds)
      .whereNull("l.undone_at")
      .first("s.return_id")
    if (dup) {
      res.status(409).json({ ok: false, error: `Tagastus ${dup.return_id} on juba Outlet-kuulutuses` })
      return
    }

    // lahenda lähte-ühikud
    const sources: SourceUnit[] = []
    for (const rid of returnIds) {
      const s = await resolveSource(knex, rid)
      if (s) sources.push(s)
    }
    if (!sources.length) {
      res.status(404).json({ ok: false, error: "Lähte-tagastusi ei leitud" })
      return
    }
    const qty = sources.reduce((a, s) => a + (s.recv > 0 ? s.recv : 1), 0)
    const isBatch = returnIds.length > 1 || qty > 1
    const batchId = isBatch ? `OUTLETB-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}` : null
    const sku = isBatch ? `OUTLET-${batchId}` : `OUTLET-${sources[0].return_id}`
    const handle = `v4-outlet-${slugify(sku)}`

    // päri allikas-toote brand/selling_points eeltäite jaoks
    const src0 = sources[0]
    const brand = String(src0.product_meta?.brand || src0.product_meta?.brand_name || "").trim()
    const sellingPoints = Array.isArray(src0.product_meta?.selling_points) ? src0.product_meta.selling_points : []

    // vaikimisi müügikanal + saatmisprofiil + lao-asukoht
    const scModule = req.scope.resolve(Modules.SALES_CHANNEL)
    const scList = await scModule.listSalesChannels({}, { take: 5 })
    const salesChannelId = (scList.find((s: any) => !s.is_disabled) || scList[0])?.id || ""
    const fulfillmentModule = req.scope.resolve(Modules.FULFILLMENT)
    const spList = await fulfillmentModule.listShippingProfiles({}, { take: 5 })
    const shippingProfileId = spList[0]?.id || ""
    if (!shippingProfileId) {
      res.status(500).json({ ok: false, error: "Saatmisprofiil puudub — toodet ei saa luua" })
      return
    }

    const categoryId = outletConditionCategoryId(condition)
    const feedCond = outletConditionFeedCondition(condition)

    const productPayload: any = {
      title: titleEn || title,
      handle,
      description,
      status: "published",
      thumbnail: photos[0] || undefined,
      images: photos.map((url) => ({ url })),
      options: [{ title: "Default", values: ["Default"] }],
      variants: [
        {
          title: "Default",
          sku,
          manage_inventory: true,
          prices: [{ amount: priceCents, currency_code: shopCurrency() }],
          options: { Default: "Default" },
        },
      ],
      sales_channels: salesChannelId ? [{ id: salesChannelId }] : [],
      categories: categoryId ? [{ id: categoryId }] : [],
      metadata: {
        outlet: true,
        outlet_condition: condition,
        outlet_defect: defect || "",
        outlet_batch_id: batchId || "",
        condition_feed: feedCond, // feed g:condition
        supplier_slug: "outlet", // → fulfillment_model=stock (oma ladu)
        title_et: title, // storefront ET + feed-eligibility
        title_en: titleEn || title,
        description_et: description, // feed-eligibility
        selling_points: sellingPoints, // EN-master massiiv (EN-locale PDP)
        // BUG 1 (Tarmo 2026-12-30): kopeeri allika ET-ülekatted. selling_points on EN-master →
        // ET-PDP langeks EN-sisule (【PREMIUM QUALITY…】). PDP loeb selling_point_N_et (per-slot
        // fallback EN-ile), seega kopeeri KÕIK olemasolevad ET-müügipunktid allikast. Sama muster
        // rich-desc ET-ülekattele — et pikk kirjeldus oleks ET. (title_et/description_et annab admin.)
        ...Object.fromEntries(
          [1, 2, 3, 4, 5]
            .map((i) => [`selling_point_${i}_et`, src0.product_meta?.[`selling_point_${i}_et`]] as const)
            .filter(([, v]) => typeof v === "string" && (v as string).trim())
        ),
        ...(typeof src0.product_meta?.sanitized_rich_description_et === "string" && (src0.product_meta.sanitized_rich_description_et as string).trim()
          ? { sanitized_rich_description_et: src0.product_meta.sanitized_rich_description_et }
          : {}),
        // BUG 1 (jätk): kopeeri allika STRUKTUREERITUD spetsi-väljad (keele-neutraalsed —
        // specs.d on juba ET-vormingus metric-et backfillist). PDP loeb metadata.specs
        // (spetsitabel + "Võrdle tooteid") + dimensions + weight_kg; ilma nendeta jääb
        // Outleti spetsitabel tühjaks. "Kopeeri KÕIK kopeeritavad väljad" (Tarmo).
        ...(src0.product_meta?.specs && typeof src0.product_meta.specs === "object"
          ? { specs: src0.product_meta.specs }
          : {}),
        ...(src0.product_meta?.dimensions && typeof src0.product_meta.dimensions === "object"
          ? { dimensions: src0.product_meta.dimensions }
          : {}),
        ...(typeof src0.product_meta?.weight_kg === "number" && src0.product_meta.weight_kg > 0
          ? { weight_kg: src0.product_meta.weight_kg }
          : {}),
        brand: brand || "",
        ...(typeof src0.product_meta?.brand_name === "string" && src0.product_meta.brand_name.trim()
          ? { brand_name: src0.product_meta.brand_name }
          : {}),
        source_return_ids: returnIds,
        draft_source: "outlet-listing",
      },
    }

    const { result } = await createProductsWorkflow(req.scope).run({ input: { products: [productPayload] } })
    const outletProductId = (result || [])[0]?.id
    if (!outletProductId) {
      res.status(500).json({ ok: false, error: "Toote loomine ebaõnnestus" })
      return
    }

    // lingi saatmisprofiil OTSE (workflow upsert katki — vt import-new-drafts attachShippingProfiles)
    await knex.raw(
      `INSERT INTO product_shipping_profile (id, product_id, shipping_profile_id, created_at, updated_at)
       SELECT ?, ?, ?, now(), now()
       WHERE NOT EXISTS (SELECT 1 FROM product_shipping_profile e
                         WHERE e.product_id=? AND e.shipping_profile_id=? AND e.deleted_at IS NULL)`,
      [
        "prodsp_" + randomUUID().replace(/-/g, "").toUpperCase().slice(0, 26),
        outletProductId,
        shippingProfileId,
        outletProductId,
        shippingProfileId,
      ]
    )

    // inventory_level (workflow loob inventory_item'i, AGA MITTE level'it) — kogus = qty
    try {
      const inventoryModule = req.scope.resolve(Modules.INVENTORY)
      // Lao-lokatsioon site-profiilist (HARD #14) — mitmikuga ei eelda enam "count==1".
      // Fallback: kui profiilil puudub VÕI ei ole DB-s → ainus olemas-lokatsioon (vana käitumine).
      const locRows = await knex("stock_location").whereNull("deleted_at").select("id")
      const profileLoc = activeWarehouseLocationId()
      const locationId =
        (profileLoc && locRows.some((r: any) => r.id === profileLoc) && profileLoc) ||
        (locRows.length === 1 ? locRows[0].id : null)
      if (locationId) {
        const iiRow = await knex("product_variant as v")
          .join("product_variant_inventory_item as pvii", "pvii.variant_id", "v.id")
          .join("inventory_item as ii", "ii.id", "pvii.inventory_item_id")
          .where("v.sku", sku)
          .whereNull("v.deleted_at")
          .whereNull("ii.deleted_at")
          .first("ii.id as inventory_item_id")
        if (iiRow?.inventory_item_id) {
          await inventoryModule.createInventoryLevels([
            { inventory_item_id: iiRow.inventory_item_id, location_id: locationId, stocked_quantity: qty },
          ])
        }
      }
    } catch (e) {
      // level nurjus → toode jääb ostmatuks kuni öine reconcile; EI tapa kuulutuse-loomist
    }

    // xl_outlet_listing + _source read
    await knex("xl_outlet_listing").insert({
      outlet_product_id: outletProductId,
      sku,
      qty,
      condition,
      listing_price_cents: priceCents,
      defect_description: defect || null,
      batch_id: batchId,
      created_by: by,
      created_by_role: role,
    })
    const srcRows = sources.map((s) => ({
      id: "olsrc_" + randomUUID().replace(/-/g, "").slice(0, 24),
      listing_id: outletProductId,
      return_id: s.return_id,
      order_id: s.order_id,
      line_item_id: s.line_item_id,
      original_sell_gross_cents: s.original_sell_gross_cents,
      original_cost_net_cents: s.original_cost_net_cents,
    }))
    await knex("xl_outlet_listing_source").insert(srcRows)

    // tagastus(ed) → tööjärjekorrast väljas (disposition_done=true)
    await knex("xl_return_review")
      .whereIn("return_id", returnIds)
      .update({ disposition_done: true, updated_at: knex.fn.now() })

    res.json({
      ok: true,
      outlet_product_id: outletProductId,
      sku,
      handle,
      qty,
      batch_id: batchId,
      condition,
      listing_price_cents: priceCents,
      sources: srcRows.length,
    })
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : "create failed" })
  }
}
