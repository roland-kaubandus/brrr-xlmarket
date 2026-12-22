-- 021-xl-return-customer.sql — RMA F1 kliendi tagastusvorm: fotod (PRIVAATNE Scaleway) + nõusolek + kanal.
--
-- Part F1 (Tarmo 2026-12-22): klient esitab tagastuse ise (konto / tellimuse-kirja link).
--   Lisab olemasolevale tagastus-torule (017 review, 018 reason):
--     • xl_return_photo — kliendi üleslaetud fotode VIITED (object_key privaatses Scaleway bucketis;
--       PII: aadressisildid/näod/kodu → EI avalik, admin näeb AINULT ajutise allkirjastatud lingiga).
--       Baidid ei lähe DB-sse — ainult võti + bucket + meta. Kustutamine = object-storage deleteObject.
--     • xl_return_reason laiend: consent_withdrawal (14p taganemise kinnitus) + channel (kust esitati)
--       + customer_note (kliendi vaba märge) + customer_email (kes esitas).
--
-- Koodid/skoop SSoT: storefront+backend return-taxonomy.ts. Fotode upload-kaitse: storefront upload-guard.ts.
-- Idempotentne. Rakendus: stack-luku all docker cp + psql -f (ON_ERROR_STOP).

BEGIN;

-- Kliendi tagastus-fotod (viited privaatsesse objekt-salvestusse).
CREATE TABLE IF NOT EXISTS xl_return_photo (
  id            bigserial PRIMARY KEY,
  return_id     text NOT NULL,
  order_id      text,
  object_key    text NOT NULL,          -- võti privaatses bucketis (nt rma/<return_id>/<uuid>.webp)
  bucket        text NOT NULL,          -- SCW_S3_BUCKET_PRIVATE väärtus salvestamise hetkel
  content_type  text,                   -- alati image/webp (processImage re-encode)
  bytes         integer,                -- töödeldud suurus
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_xl_return_photo_return ON xl_return_photo(return_id);
CREATE INDEX IF NOT EXISTS idx_xl_return_photo_order ON xl_return_photo(order_id);

-- Nõusolek + kanal + kliendi märge (loomise-hetke metaandmed).
ALTER TABLE xl_return_reason ADD COLUMN IF NOT EXISTS consent_withdrawal boolean;   -- 14p taganemise kinnitus (true=kinnitas)
ALTER TABLE xl_return_reason ADD COLUMN IF NOT EXISTS consent_at         timestamptz;
ALTER TABLE xl_return_reason ADD COLUMN IF NOT EXISTS channel            text;       -- admin|account|email_link
ALTER TABLE xl_return_reason ADD COLUMN IF NOT EXISTS customer_note      text;       -- kliendi vaba tekst (eraldi reason_detail'ist)
ALTER TABLE xl_return_reason ADD COLUMN IF NOT EXISTS customer_email     text;       -- kes esitas (klient)

COMMIT;
