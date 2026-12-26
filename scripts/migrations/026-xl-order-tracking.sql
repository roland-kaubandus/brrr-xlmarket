-- 026-xl-order-tracking.sql — Moodul 2 "Jälgimiskoodid / pakid" (Tarmo 2026-12-26).
--
-- MIKS: dropship-tellimus võib saabuda MITME eri pakina (tarnija saadab tooted eraldi).
-- Iga pakk saab oma jälgimiskoodi, mille admin sisestab käsitsi. Iga lisatud kood saadab
-- KOHE kliendile eraldi paki-kirja ("Kiri IGA paki kohta", Tarmo 2026-12-26) → email_sent_at.
--
-- "Väljastatud" = käsitsi nupp (OrderDetailClient "Märgi täielikult väljastatuks"), AGA:
--   erand 1 — tellimus 1 toode × kogus 1 → esimene kood = automaatselt väljastatud (ei saa
--             olla mitu pakki) → backend loob kohe ka Medusa fulfillmenti.
--   erand 2 — Telegram-meeldetuletus, kui makstud + X päeva (xl_setting.dispatch_reminder_days)
--             pole täielikult väljastatud (öine cron). Vt 027-xl-setting.sql.
--
-- Üks rida = (order_id, tracking_code). Idempotent. Rakenda KÄSITSI stack-luku all.

BEGIN;

CREATE TABLE IF NOT EXISTS xl_order_tracking (
  id            text         PRIMARY KEY,
  order_id      text         NOT NULL,
  package_no    integer      NOT NULL DEFAULT 1,            -- mitmes pakk (1,2,3…)
  tracking_code text         NOT NULL,                      -- jälgimisnumber (admin sisestab)
  carrier       text,                                       -- kulleri nimi (valikuline)
  tracking_url  text,                                       -- kuller-link (valikuline)
  email_sent_at timestamptz,                                -- paki-kiri saadetud (NULL = pole veel)
  note          text,
  created_at    timestamptz  NOT NULL DEFAULT now(),
  created_by    text,                                       -- actor_detail (kes lisas)
  CONSTRAINT uq_xl_order_tracking_order_code UNIQUE (order_id, tracking_code)
);

CREATE INDEX IF NOT EXISTS ix_xl_order_tracking_order ON xl_order_tracking (order_id);

COMMIT;
