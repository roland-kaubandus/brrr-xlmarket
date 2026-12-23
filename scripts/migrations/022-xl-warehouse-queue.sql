-- 022-xl-warehouse-queue.sql — RMA F2 lao-vaade (saatuse-järgi ootenimekirjad).
--
-- F2 (Tarmo 2026-12-23): lao-vaade grupeerib dispositsiooniga-AGA-käitlemata tagastused
--   saatuse järgi (restock/outlet/remont/praak/tarnijale). Andmemudel on JUBA olemas
--   (017 review + 018 disposition): disposition / disposition_done / disposition_at / disposition_done_at.
--   AINUS lisa = `alerted_at` — öise Telegram-hoiatuse ANTI-SPÄMM (hoiata rea kohta ÜKS kord,
--   mitte iga öö; uus dispositsioon nullib done=false AGA mitte alerted_at — hoiatus uueneb
--   ainult kui rida ületab uuesti läve pärast käitlemist). Idempotentne.
--
-- Rakendus: stack-luku all docker cp + psql -f (ON_ERROR_STOP). HARD RULE #9.

BEGIN;

-- Öise hoiatuse anti-spämm: millal sellest reast viimati Telegrami hoiatati (>300 € grupp / >60 p).
-- NULL = pole veel hoiatatud. Käitlemisel (disposition_done=true) jääb alles; uus dispositsioon
-- EI nulli seda (vt job loogika: hoiata ainult kui alerted_at IS NULL).
ALTER TABLE xl_return_review ADD COLUMN IF NOT EXISTS alerted_at timestamptz;

-- Lao-vaate päring: WHERE disposition IS NOT NULL AND disposition_done = false.
CREATE INDEX IF NOT EXISTS idx_xl_return_review_queue
  ON xl_return_review (disposition, disposition_done)
  WHERE disposition IS NOT NULL;

COMMIT;
