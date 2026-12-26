-- 027-xl-setting.sql — Jagatud seadete-mehhanism + ajalugu (Tarmo 2026-12-26).
--
-- MIKS: Moodul 2 vajab "dispatch_reminder_days" (nt 5) ja Moodul 4 "PRO allahindlus"
-- koos AJALOOGA. Üks jagatud key-value seadete-tabel + append-only muudatuste-logi
-- (HARD #5 — üks SSoT, mitu kutsujat; HARD #6 — nähtavus + tagasipööratavus).
--
--   xl_setting          = praegune väärtus (key PK). value_text hoiab JSON/teksti/numbri.
--   xl_setting_history  = iga muudatus (append-only): vana→uus, kes, millal, miks.
--
-- Väärtused EI ole saladused (HARD #11 ei kehti — need on äriparameetrid, logitavad).
-- Idempotent seed: dispatch_reminder_days=5. Rakenda KÄSITSI stack-luku all.

BEGIN;

CREATE TABLE IF NOT EXISTS xl_setting (
  key          text         PRIMARY KEY,
  value_text   text         NOT NULL,
  updated_at   timestamptz  NOT NULL DEFAULT now(),
  updated_by   text
);

CREATE TABLE IF NOT EXISTS xl_setting_history (
  id          bigserial    PRIMARY KEY,
  key         text         NOT NULL,
  old_value   text,
  new_value   text         NOT NULL,
  changed_at  timestamptz  NOT NULL DEFAULT now(),
  changed_by  text,
  reason      text
);

CREATE INDEX IF NOT EXISTS ix_xl_setting_history_key ON xl_setting_history (key, changed_at DESC);

-- Seed: väljastamise-meeldetuletuse päevade arv (Moodul 2 erand 2). Ainult kui puudub.
INSERT INTO xl_setting (key, value_text, updated_by)
VALUES ('dispatch_reminder_days', '5', 'migration-027')
ON CONFLICT (key) DO NOTHING;

COMMIT;
