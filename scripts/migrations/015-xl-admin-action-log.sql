-- Migration 015: xl_admin_action_log — XL Admini tegevuste-logi (B.5).
-- Kasutab: backend/src/api/admin/xl-action-log/route.ts (append + list),
--          storefront logAction() SSoT (lib/admin-actions.ts) kõigi mutatsioonide juures.
--
-- MIKS MIGRATSIOON: prod (cutover) peab selle saama automaatselt. Kanooniline skeem
-- elab SIIN; backend-route EI loo tabelit vaikselt. Idempotentne (IF NOT EXISTS).
--
-- IGA tegevus logitakse (kes/millal/mis) — eriti RAHA-refund (Tarmo 2026-12-19).
-- Append-only (nagu review_decision_log); undo jätab rea alles + märgib undone_at/undone_by.
--
-- ERISTUS review_decision_log'ist: see tabel = XL Admini ÄRI-tegevused (tellimus,
--   tagastus, refund, kasutaja-haldus, väljastus), MITTE taksonoomia/klassifikaator.
--
-- actor_email = tegelik tegija (DB-kasutaja e-post | tarmo@naissaar.eu hädaabi | skript)
-- actor_role  = 'admin' | 'ladu' | 'müük' | 'emergency'
-- channel     = 'ui' (sisselogitud brauser) | 'emergency-env' (env-hädaabi-login)
--             | 'api' (otse backend) | 'webhook' (Montonio jms)

BEGIN;

CREATE TABLE IF NOT EXISTS xl_admin_action_log (
  id          bigserial PRIMARY KEY,
  created_at  timestamptz NOT NULL DEFAULT now(),
  actor_email text NOT NULL,
  actor_role  text,
  channel     text NOT NULL DEFAULT 'ui',
  action      text NOT NULL,              -- nt 'user.create' | 'user.deactivate' | 'return.receive' | 'refund.issue' | 'login.emergency'
  entity_type text,                       -- 'user' | 'order' | 'return' | 'refund' | 'session'
  entity_id   text,
  detail      jsonb NOT NULL DEFAULT '{}',-- struktuurne (summad sentides, enne→pärast) — EI saladusi
  ip          text,
  undone_at   timestamptz,
  undone_by   text
);

CREATE INDEX IF NOT EXISTS idx_xaal_recent
  ON xl_admin_action_log (id DESC);

CREATE INDEX IF NOT EXISTS idx_xaal_entity
  ON xl_admin_action_log (entity_type, entity_id);

CREATE INDEX IF NOT EXISTS idx_xaal_actor
  ON xl_admin_action_log (actor_email, id DESC);

COMMIT;
