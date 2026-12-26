-- 029-xl-supplier-invoice.sql — Moodul 3 "Tarnija arve" (Tarmo 2026-12-26).
--
-- MIKS: dropship-tellimuse (VEVOR) PÄRIS ostuhind selgub alles tarnija arvelt (API/EDI pole).
-- Admin sisestab arve summa (tooted neto, KM-ta) + tarne (neto) → see jaotatakse selle
-- (order, supplier) ridadele `xl_order_line_cost.invoice_cost_net_cents`-i (cost_source='invoice',
-- "✓ arvelt"). Arve-dokumendi SSoT = xl_supplier_order rida (laiendatud siin), MOODUL 1 rida.
--
-- KM: 0% pöördmaksustamine (reverse charge), VEVOR KMKR EE100217007 — see on tarnija-konstant
-- (config/suppliers.yaml → getSupplierTax), MITTE rea-väli. invoice_net_cents = KM-ta neto.
--
-- Rakenda KÄSITSI (docker cp + psql -f, ON_ERROR_STOP=1) stack-luku all. Idempotent.

BEGIN;

ALTER TABLE xl_supplier_order
  ADD COLUMN IF NOT EXISTS invoice_no             text,         -- tarnija arve-number (admin sisestab)
  ADD COLUMN IF NOT EXISTS invoice_net_cents      integer,      -- TOOTED neto sentides (KM-ta) — arve SSoT
  ADD COLUMN IF NOT EXISTS invoice_shipping_cents integer,      -- TARNE neto sentides (KM-ta); EI lähe toote-cost_net sisse
  ADD COLUMN IF NOT EXISTS invoice_received_at    timestamptz,  -- millal arve sisestati
  ADD COLUMN IF NOT EXISTS invoice_by             text;         -- actor_detail (kes sisestas)

COMMIT;
