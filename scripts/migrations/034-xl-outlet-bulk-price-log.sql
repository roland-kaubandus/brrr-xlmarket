-- 034-xl-outlet-bulk-price-log.sql — Outlet massihinna UNDO-logi (Tarmo 2026-12-30).
--
-- Massihind (/admin/xl-outlet-listing/bulk-price) salvestab iga muudetud kuulutuse
-- VANA + UUE hinna ühe bulk_op_id alla → "Võta massihind tagasi" (undo) taastab vana hinna.
-- HARD #6: nähtavus (UI näitab viimaseid massitöid) + undo (täielik pööramine) asendab eel-kinnituse.
--
-- Undo on OHUTU (ei klobberda hilisemat käsitsi-muudatust): taastab AINULT kuulutused, mille
-- praegune hind == massihinna UUS väärtus (= pole vahepeal muudetud) JA kuulutus müümata.
-- Vahepeal müüdud/muudetud → skip (raporteeritakse), log-rida jääb undone_at=NULL (audit).
--
-- Rakenda KÄSITSI stack-luku all: docker cp + psql -v ON_ERROR_STOP=1 -f. Idempotent.

BEGIN;

CREATE TABLE IF NOT EXISTS xl_outlet_bulk_price_log (
  id                 text PRIMARY KEY,           -- rea id (uuid)
  bulk_op_id         text NOT NULL,              -- rühmitab ühe massitöö (BULKOP-...)
  outlet_product_id  text NOT NULL,              -- xl_outlet_listing.outlet_product_id
  sku                text,
  old_price_cents    integer NOT NULL,           -- hind ENNE massitööd (undo taastab selle)
  new_price_cents    integer NOT NULL,           -- hind, mille massitöö määras
  mode               text NOT NULL,              -- 'fixed' | 'discount_pct'
  value              numeric NOT NULL,           -- fikseeritud sent VÕI allahindlus-%
  created_by         text,                       -- actor_email
  created_at         timestamptz NOT NULL DEFAULT now(),
  undone_at          timestamptz,                -- NULL = aktiivne; täidetud = tagasi võetud
  undone_by          text
);

CREATE INDEX IF NOT EXISTS idx_xobpl_op     ON xl_outlet_bulk_price_log (bulk_op_id);
CREATE INDEX IF NOT EXISTS idx_xobpl_active ON xl_outlet_bulk_price_log (bulk_op_id) WHERE undone_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_xobpl_recent ON xl_outlet_bulk_price_log (created_at DESC);

COMMIT;
