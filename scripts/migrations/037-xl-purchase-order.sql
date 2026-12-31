-- 037 — Ostutellimused (Järk 2b). Tarnijalt tellimine → vastuvõtt (kaalutud keskmine).
-- Idempotentne: CREATE TABLE IF NOT EXISTS + veergude IF NOT EXISTS.
-- Vastuvõtt kirjutab xl_stock_movement(receive) kaudu xl_stock_cost kaalutud keskmise (036 SSoT).
BEGIN;

CREATE TABLE IF NOT EXISTS xl_purchase_order (
  id            text PRIMARY KEY,
  supplier_slug text,
  status        text NOT NULL DEFAULT 'draft'
                CHECK (status IN ('draft','ordered','received','closed','cancelled')),
  reference     text,
  note          text,
  actor         text,
  ordered_at    timestamptz,
  received_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS xl_purchase_order_line (
  id                       text PRIMARY KEY,
  po_id                    text NOT NULL REFERENCES xl_purchase_order(id) ON DELETE CASCADE,
  variant_id               text NOT NULL,
  sku                      text,
  qty_ordered              int  NOT NULL DEFAULT 0,
  qty_received             int  NOT NULL DEFAULT 0,
  expected_cost_net_cents  int,
  actual_cost_net_cents    int,
  created_at               timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_xl_po_status     ON xl_purchase_order(status);
CREATE INDEX IF NOT EXISTS idx_xl_po_supplier   ON xl_purchase_order(supplier_slug);
CREATE INDEX IF NOT EXISTS idx_xl_po_line_po    ON xl_purchase_order_line(po_id);
CREATE INDEX IF NOT EXISTS idx_xl_po_line_vari  ON xl_purchase_order_line(variant_id);

COMMIT;
