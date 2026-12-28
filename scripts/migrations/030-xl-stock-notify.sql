-- 030-xl-stock-notify.sql — "Teata, kui saabub" (Moodul 10, Tarmo 2026-12-28).
--
-- MIKS: ajutiselt otsas (in_stock=false, EI arhiveeritud) toote lehel saab klient jätta
-- e-posti → kui toode tuleb LAOSSE tagasi (Meili in_stock=true), saadame ÜHE teate.
--
--   xl_stock_notify = soovi-rida (product_id + email). notified_at täidetakse SAATMISEL
--   (anti-spämm: ÜKS teade soovi kohta; uus soov sama tootele pärast teadet = uus rida).
--
-- KAITSED (job + route): ootel-read = notified_at IS NULL. Osaline unikaalindeks hoiab,
-- et sama (product_id, lower(email)) ei teki MITU ootel-rida (idempotentne subscribe).
-- Väärtused EI ole saladused (HARD #11 ei kehti). Idempotent. Rakenda KÄSITSI stack-luku all.

BEGIN;

CREATE TABLE IF NOT EXISTS xl_stock_notify (
  id           bigserial    PRIMARY KEY,
  product_id   text         NOT NULL,
  handle       text,
  email        text         NOT NULL,
  locale       text         NOT NULL DEFAULT 'et',
  created_at   timestamptz  NOT NULL DEFAULT now(),
  notified_at  timestamptz,
  ip           text,
  ua           text
);

-- Idempotentne subscribe: AINULT üks OOTEL-rida (notified_at IS NULL) sama toote+aadressi kohta.
-- Pärast teadet (notified_at täidetud) võib klient uuesti liituda (uus ootel-rida) → osaline indeks.
CREATE UNIQUE INDEX IF NOT EXISTS uq_xl_stock_notify_pending
  ON xl_stock_notify (product_id, lower(email))
  WHERE notified_at IS NULL;

-- Job valib ootel-read toote kaupa (dispatch).
CREATE INDEX IF NOT EXISTS ix_xl_stock_notify_pending_product
  ON xl_stock_notify (product_id)
  WHERE notified_at IS NULL;

COMMIT;
