-- 018-xl-return-reason-disposition.sql — tagastuse PÕHJUS (part 2) + KAUBA-SAATUS (part 3).
--
-- Part 2 — PÕHJUS (loomisel): dropdown-valik (14-päevane taganemine / defekt / transpordikahjustus /
--   vale toode / ei sobinud / muu+selgitus). Salvestub statistika + juriidika jaoks (taganemine ≠ defekt).
--   Koodid SSoT: storefront/lib/return-taxonomy.ts + backend/src/lib/return-taxonomy.ts.
--
-- Part 3 — KAUBA-SAATUS (vastuvõtul, koos vastab/ei-vasta): müüki tagasi / outlet (+seisukord) /
--   remonti / praak / tarnijale. Tarmo v1 valik (2026-12-20): CAPTURE + logi + tööjärjekord
--   (EI muteeri inventory_level, EI loo live Outlet-kuulutust — see on eraldi "Loo Outlet-kuulutus" samm).
--   disposition_done + disposition_queued_at = tööjärjekorra olek (pending = NOT done).
--
-- Idempotentne. Rakendus: stack-luku all docker cp + psql -f.

BEGIN;

-- Part 2: põhjus loomise-hetkel (eraldi tabel — review-tabel on vastuvõtu-hetke jaoks).
CREATE TABLE IF NOT EXISTS xl_return_reason (
  return_id      text PRIMARY KEY,
  order_id       text,
  reason_code    text,            -- enum-kood (vt return-taxonomy.ts)
  reason_detail  text,            -- vaba tekst (kohustuslik kui reason_code='muu')
  created_by     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_xl_return_reason_order ON xl_return_reason(order_id);
CREATE INDEX IF NOT EXISTS idx_xl_return_reason_code ON xl_return_reason(reason_code);

-- Part 3: kauba-saatus review-tabelisse (seatakse vastuvõtul koos matches/condition_ok).
ALTER TABLE xl_return_review ADD COLUMN IF NOT EXISTS disposition           text;  -- restock|outlet|remont|praak|tarnijale
ALTER TABLE xl_return_review ADD COLUMN IF NOT EXISTS disposition_condition text;  -- avatud_pakend|kasutatud|kahjustatud (ainult outlet)
ALTER TABLE xl_return_review ADD COLUMN IF NOT EXISTS disposition_detail    text;  -- vaba märge
ALTER TABLE xl_return_review ADD COLUMN IF NOT EXISTS disposition_by        text;
ALTER TABLE xl_return_review ADD COLUMN IF NOT EXISTS disposition_at        timestamptz;
ALTER TABLE xl_return_review ADD COLUMN IF NOT EXISTS disposition_done      boolean NOT NULL DEFAULT false; -- tööjärjekord: false=ootel
ALTER TABLE xl_return_review ADD COLUMN IF NOT EXISTS disposition_done_at   timestamptz;

CREATE INDEX IF NOT EXISTS idx_xl_return_review_disposition
  ON xl_return_review(disposition) WHERE disposition IS NOT NULL AND disposition_done = false;

COMMIT;
