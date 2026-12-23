-- 023-xl-order-line-cost.sql — cost_net SNAPSHOT tellimuse real (Tarmo 2026-12-23).
--
-- MIKS: cost_net/marginaal on seni TULETATUD kuvamisel praeguse variandi hinnast
-- (xl-order-enrich → deriveCostMargin) → triivib, kui toode hiljem ümber-hinnastatakse;
-- variant kustutatud → kulu kaob. SNAPSHOT jäädvustab tellimuse-hetke väärtuse reale
-- (külmutatud), mida kasutavad: XL Admin tellimuste kulu/marginaal, lao-vaade (F2),
-- kreeditarve, kuu-aruanne, hilisemad hanked.
--
-- Rakenda KÄSITSI (docker cp + psql -f, ON_ERROR_STOP=1) stack-luku all. Idempotent.
-- line_item_id = order_line_item.id (PK — üks snapshot rea kohta, UPSERT).

BEGIN;

CREATE TABLE IF NOT EXISTS xl_order_line_cost (
  line_item_id          text PRIMARY KEY,
  order_id              text NOT NULL,
  variant_id            text,
  supplier_slug         text,
  supplier_sku          text,
  cost_net_cents        integer,        -- netokulu sentides (snapshot-hetk); NULL kui teadmata
  sell_gross_cents      integer,        -- order_line_item.unit_price snapshot (margin stabiilsus)
  quantity              integer,
  margin                numeric,        -- 0..1 snapshot-hetkel
  margin_source         text,           -- stored | derived | ambiguous | unknown
  pricing_rules_version text,           -- config/pricing-rules.yaml version (SSoT hook)
  estimated             boolean NOT NULL DEFAULT true,  -- false = täpne (stored margin, uus tellimus); true = ≈ hinnanguline (backfill / tuletatud)
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_xl_order_line_cost_order ON xl_order_line_cost (order_id);

COMMIT;
