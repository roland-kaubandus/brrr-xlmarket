-- 036-xl-stock-ledger.sql — Oma-lao liikumis-pearaamat + kaalutud keskmine soetushind (Järk 2a).
--
-- KAKS tabelit (oma-lao SSoT, eraldi Medusa inventory_level dropship-tõest):
--   xl_stock_movement — APPEND-ONLY pearaamat (iga vastuvõtt/korrigeerimine/müük/tagastus/import).
--                        Undo = undone_at märge (rida EI kustutata, audit; HARD #6 undo).
--   xl_stock_cost      — JOOKSEV seis (qty_on_hand + kaalutud keskmine avg_cost_net_cents),
--                        tuletatud (replay) kõigist mitte-undone liikumistest → ALATI korrektne.
--
-- Kaalutud keskmine (Tarmo kinnitatud, FIFO mitte): cost-kandev sisse-liikumine (receive/import)
--   avg = (vana_qty×vana_avg + delta×unit_cost) / (vana_qty+delta); muu (müük/tagastus/korrig.)
--   muudab ainult qty, avg jääb. Replay-loogika = scripts/lib/stock-ledger.ts SSoT (HARD #5).
--
-- Idempotent (CREATE TABLE IF NOT EXISTS + CREATE INDEX IF NOT EXISTS). Rakenda stack-luku all:
-- docker cp + psql -v ON_ERROR_STOP=1 -f.

BEGIN;

CREATE TABLE IF NOT EXISTS xl_stock_movement (
  id                  text PRIMARY KEY,
  variant_id          text NOT NULL,
  sku                 text,
  location_id         text NOT NULL,
  delta               integer NOT NULL,            -- + sisse (vastuvõtt/tagastus/import), - välja (müük/tühistus)
  reason              text NOT NULL,               -- receive|import|adjust|return|cancel|sale
  ref                 text,                        -- order_id / po_id / csv batch viide
  unit_cost_net_cents integer,                     -- receive/import korral ühe tüki soetushind (neto); muidu NULL
  actor               text,                        -- kes (XL Admin e-post VÕI skripti-nimi; EI inimest masina asemel, HARD #8)
  note                text,
  batch_id            text,                        -- rühmita massi-/CSV-import undo jaoks
  created_at          timestamptz NOT NULL DEFAULT now(),
  undone_at           timestamptz,
  undone_by           text,
  CONSTRAINT xl_stock_movement_reason_chk
    CHECK (reason IN ('receive','import','adjust','return','cancel','sale'))
);
CREATE INDEX IF NOT EXISTS ix_xl_stock_movement_variant ON xl_stock_movement (variant_id, location_id);
CREATE INDEX IF NOT EXISTS ix_xl_stock_movement_batch   ON xl_stock_movement (batch_id);
CREATE INDEX IF NOT EXISTS ix_xl_stock_movement_created ON xl_stock_movement (created_at);

CREATE TABLE IF NOT EXISTS xl_stock_cost (
  variant_id          text NOT NULL,
  location_id         text NOT NULL,
  sku                 text,
  qty_on_hand         integer NOT NULL DEFAULT 0,
  avg_cost_net_cents  integer NOT NULL DEFAULT 0,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (variant_id, location_id)
);

COMMIT;
