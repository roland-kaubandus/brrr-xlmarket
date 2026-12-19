-- 017-xl-return-review.sql — B.6 samm 2: tagastuse ülevaatuse linnukesed (XL Admin).
--
-- Tagastuse admin-ülevaatus kolmes sammus (Tarmo sõnum F):
--   saabus     = kaup füüsiliselt kohal (Medusa native return.received_at → SIIN ei dubleeri)
--   vastab     = kaup VASTAB tagastuse põhjusele (õige toode/kogus)   [matches]
--   seisukord  = kauba SEISUKORD korras (müügikõlblik / ootuspärane)   [condition_ok]
--
-- Hoiame linnukesed MEIE tabelis, MITTE Medusa return.metadata's — ei võitle
-- Medusa tagastuse-olekumasinaga, ja samm 3 (auto-refund) loeb `matches`-lippu siit.
-- "saabus" jääb Medusa native received_at'i peale (kreeditarve käivitub sellest juba).
--
-- Idempotentne (IF NOT EXISTS). Rakendus: stack-luku all docker cp + psql -f.

BEGIN;

CREATE TABLE IF NOT EXISTS xl_return_review (
  return_id     text PRIMARY KEY,
  order_id      text,
  matches       boolean,          -- vastab: NULL=hindamata, true/false=otsustatud
  condition_ok  boolean,          -- seisukord: NULL=hindamata
  note          text,
  reviewed_by   text,             -- actor_email (xl_admin_action_log'iga kooskõlas)
  reviewed_role text,
  reviewed_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_xl_return_review_order ON xl_return_review(order_id);

COMMIT;
