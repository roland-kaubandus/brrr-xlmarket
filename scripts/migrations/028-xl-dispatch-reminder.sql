-- 028-xl-dispatch-reminder.sql — Moodul 2 erand 2 anti-spämm marker (Tarmo 2026-12-26).
--
-- MIKS: öine job hoiatab Telegramis, kui tellimus on makstud AGA X päeva (xl_setting
-- dispatch_reminder_days) pole täielikult väljastatud ("et ükski tellimus ei ununeks poolikuna").
-- Anti-spämm (HARD #6 — nähtavus, MITTE spämm, nagu xl_return_review.alerted_at): hoiata
-- tellimuse kohta ÜKS kord → marker siin. Väljastamisel tellimus kaob järjekorrast (marker jääb).
--
-- Idempotent. Rakenda KÄSITSI stack-luku all.

BEGIN;

CREATE TABLE IF NOT EXISTS xl_dispatch_reminder (
  order_id     text         PRIMARY KEY,
  reminded_at  timestamptz  NOT NULL DEFAULT now(),
  display_id   integer
);

COMMIT;
