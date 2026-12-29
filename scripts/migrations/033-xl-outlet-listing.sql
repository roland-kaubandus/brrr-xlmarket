-- 033-xl-outlet-listing.sql — Outlet-kuulutuse looja (Tarmo 2026-12-29).
--
-- Tagastatud ühik (disposition=outlet) → UUS Medusa-toode Outlet-poodi + seos aruandesse.
-- Kaks osa:
--   (A) 2 UUT Outlet-SEISUND-ämbrit (4 seisundit = 4 ämbrit, Tarmo 2026-12-29):
--         pcat_outlet_ku "Kasutatud"        (toode kasutatud, töökorras)
--         pcat_outlet_df "Defektiga toode"  (tootel puudus/kahjustus, kirjeldus kohustuslik)
--       (Avatud pakend pcat_outlet_ap + Rikutud pakend pcat_outlet_rp on juba olemas.)
--       Badge-sildid genereerib gen-category-tree.mjs taxonomy.yaml seisund_mains-ist.
--   (B) xl_outlet_listing (üks rida per kuulutus = üks Medusa-toode) +
--       xl_outlet_listing_source (üks rida per LÄHTE-ühik; partii = mitu rida).
--       Müügiseos (sold_at/sale_order_id/resale_gross) → aruande outlet.resaleRevenue
--       täitub automaatselt (order.placed hook). Partii aruandes: tulu+kulu jaotatakse
--       lähte-ühikutele PROPORTSIONAALSELT algse brutoga.
--
-- Rakenda KÄSITSI stack-luku all: docker cp + psql -v ON_ERROR_STOP=1 -f. Idempotent.

BEGIN;

-- ── (A) 2 uut Outlet-ämbrit ───────────────────────────────────────────────
INSERT INTO product_category (id, name, description, handle, mpath, is_active, is_internal, rank, parent_category_id)
VALUES
  ('pcat_outlet_ku', 'Kasutatud',       '', 'v4-outlet-kasutatud',        'pcat_v4_l26.pcat_outlet_ku', true, false, 3, 'pcat_v4_l26'),
  ('pcat_outlet_df', 'Defektiga toode', '', 'v4-outlet-defektiga-toode',  'pcat_v4_l26.pcat_outlet_df', true, false, 4, 'pcat_v4_l26')
ON CONFLICT (id) DO NOTHING;

-- ── (B1) xl_outlet_listing — kuulutus (= üks Medusa-toode) ─────────────────
CREATE TABLE IF NOT EXISTS xl_outlet_listing (
  outlet_product_id    text PRIMARY KEY,         -- loodud Medusa product.id
  sku                  text,                     -- OUTLET-<return_id> / OUTLET-BATCH-<ts>
  qty                  integer NOT NULL DEFAULT 1,   -- partii suurus (mitu ühikut ühes kuulutuses)
  condition            text NOT NULL,            -- OutletConditionCode (avatud/rikutud_pakend/kasutatud/kahjustatud)
  listing_price_cents  integer NOT NULL,         -- BRUTO (KM sees), hind mille admin määras
  defect_description   text,                     -- puuduste kirjeldus (kohustuslik kasutatud/kahjustatud — route valideerib)
  batch_id             text,                     -- rühmitab koos loodud kuulutused (massitöö/partii)
  created_by           text,                     -- actor_email
  created_by_role      text,
  sold_at              timestamptz,              -- NULL kuni müüdud (order.placed hook)
  sale_order_id        text,                     -- NULL kuni müüdud
  resale_gross_cents   integer,                  -- tegelik müügihind BRUTO (müügihetkel); NULL kuni müüdud
  undone_at            timestamptz,              -- pehme undo (kuulutus tühistatud)
  undone_by            text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_xl_outlet_listing_batch    ON xl_outlet_listing (batch_id);
CREATE INDEX IF NOT EXISTS idx_xl_outlet_listing_sold     ON xl_outlet_listing (sold_at);
CREATE INDEX IF NOT EXISTS idx_xl_outlet_listing_saleord  ON xl_outlet_listing (sale_order_id);

-- ── (B2) xl_outlet_listing_source — üks rida per LÄHTE-ühik ────────────────
-- Partii: N tagastatud ühikut → N rida, kõik sama listing_id. Aruandes tulu+kulu
-- jaotatakse nendele ridadele proportsionaalselt original_sell_gross_cents-iga.
CREATE TABLE IF NOT EXISTS xl_outlet_listing_source (
  id                        text PRIMARY KEY,
  listing_id                text NOT NULL REFERENCES xl_outlet_listing (outlet_product_id) ON DELETE CASCADE,
  return_id                 text,               -- tagastuse id (müügiseose võti aruandes)
  order_id                  text,               -- algne tellimus, kust ühik müüdi
  line_item_id              text,               -- algne tellimuse-rida
  original_sell_gross_cents integer,            -- kliendi makstud BRUTO (jaotuse kaal)
  original_cost_net_cents   integer,            -- meie NETOKULU (xl_order_line_cost snapshot)
  created_at                timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_xl_outlet_source_listing ON xl_outlet_listing_source (listing_id);
CREATE INDEX IF NOT EXISTS idx_xl_outlet_source_return  ON xl_outlet_listing_source (return_id);

COMMIT;
