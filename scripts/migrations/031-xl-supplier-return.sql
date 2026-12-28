-- 031-xl-supplier-return.sql — Moodul 5 "Tarnijale tagasi" jälgimine.
--
-- Kui tagastuse dispositsioon = 'tarnijale' (vt xl_return_review.disposition, migr 018),
-- jälgitakse SIIN tarnija-poolse tagastuse/garantii käiku: tarnija tagastuse nr, staatus,
-- esitamise/lahenemise kuupäevad. XL Admin kuvab tarnija-konto lingi (suppliers.yaml
-- return_url_template, tarnija-agnostiline — HARD #5) + selle vormi.
--
-- Staatused (Tarmo 2026-12-28): esitatud → kinnitatud → lahendatud_raha | lahendatud_asendus
--   | tagasi_lykatud. "Avatud" (lahendamata) = esitatud | kinnitatud → >30 p avatud → Telegram.
--
-- Võti = return_id (üks tagastus → üks tarnija-tagastuse kirje). Idempotentne UPSERT.
-- Tabel puudub → route GET degradeerub (fail-safe, UI jääb kasutatavaks), nagu xl_supplier_order.

BEGIN;

CREATE TABLE IF NOT EXISTS xl_supplier_return (
  id                 text PRIMARY KEY,
  return_id          text NOT NULL,
  order_id           text,
  supplier_slug      text NOT NULL,
  supplier_return_no text,
  status             text NOT NULL DEFAULT 'esitatud',  -- esitatud|kinnitatud|lahendatud_raha|lahendatud_asendus|tagasi_lykatud
  submitted_at       timestamptz,
  resolved_at        timestamptz,
  note               text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  updated_by         text,
  alerted_at         timestamptz
);

-- Üks tarnija-tagastuse kirje tagastuse kohta.
CREATE UNIQUE INDEX IF NOT EXISTS uq_xl_supplier_return_return
  ON xl_supplier_return(return_id);

-- Avatud (lahendamata) read — >30 p hoiatuse-job'i jaoks (alerted_at IS NULL = veel hoiatamata).
CREATE INDEX IF NOT EXISTS ix_xl_supplier_return_open
  ON xl_supplier_return(submitted_at)
  WHERE status IN ('esitatud', 'kinnitatud') AND alerted_at IS NULL;

COMMIT;
