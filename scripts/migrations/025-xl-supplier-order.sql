-- 025-xl-supplier-order.sql — Moodul 1 "Telli tarnijalt" (Tarmo 2026-12-26).
--
-- MIKS: dropship-tellimus (VEVOR) vajab käsitsi tarnijalt tellimist (API/EDI pole veel).
-- See tabel märgib, et tellimuse ANTUD TARNIJA read on tarnijalt tellitud + salvestab
-- tarnija tellimuse-numbri. Üks rida = (order_id, supplier_slug). Tellimuse saab jagada
-- mitme tarnija vahel (tulevased tarnijad) → iga tarnija eraldi rida.
--
-- "Saatmata tarnijale" (järjekorras) = makstud tellimus, millel on antud tarnija ridu JA
-- selle (order, supplier) kohta EI OLE rida siin. "Märgi tellituks" → INSERT.
-- Tarnija-agnostiline (HARD #5): supplier_slug tuleb deriveSupplierSlug SSoT-ist.
--
-- Rakenda KÄSITSI (docker cp + psql -f, ON_ERROR_STOP=1) stack-luku all. Idempotent.

BEGIN;

CREATE TABLE IF NOT EXISTS xl_supplier_order (
  id                text         PRIMARY KEY,
  order_id          text         NOT NULL,
  supplier_slug     text         NOT NULL,
  supplier_order_no text,                                   -- tarnija tellimuse-nr (admin sisestab)
  ordered_at        timestamptz  NOT NULL DEFAULT now(),
  ordered_by        text,                                   -- actor_detail (kes märkis)
  note              text,                                   -- valikuline märkus
  created_at        timestamptz  NOT NULL DEFAULT now(),
  updated_at        timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT uq_xl_supplier_order_order_supplier UNIQUE (order_id, supplier_slug)
);

CREATE INDEX IF NOT EXISTS ix_xl_supplier_order_order ON xl_supplier_order (order_id);
CREATE INDEX IF NOT EXISTS ix_xl_supplier_order_supplier ON xl_supplier_order (supplier_slug);

COMMIT;
