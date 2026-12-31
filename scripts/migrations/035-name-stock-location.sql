-- 035-name-stock-location.sql — Lao nimi kooskõlla site-profiiliga (Järk 1a, Tarmo 2026-12-31).
--
-- Site-profiil (config/sites/ee.json) ütleb warehouse.label = "Pärnu mnt 211 (Tallinn)".
-- Ainus stock_location (sloc_01KMS031MMFKPQW68WAE67PKXH) oli "XLMARKET Ladu".
-- See migratsioon viib lao-nime profiiliga kooskõlla — nimi = inimloetav aadress,
-- mitte üldnimi, et Kiht 2 (vastuvõtt/väljastus) näitaks ladu õige sildiga.
--
-- Idempotent: WHERE id=... AND deleted_at IS NULL; korduskäivitus = 0 rida (nimi juba õige).
-- Rakenda KÄSITSI stack-luku all: docker cp + psql -v ON_ERROR_STOP=1 -f.

BEGIN;

UPDATE stock_location
   SET name = 'Pärnu mnt 211 (Tallinn)',
       updated_at = now()
 WHERE id = 'sloc_01KMS031MMFKPQW68WAE67PKXH'
   AND deleted_at IS NULL
   AND name IS DISTINCT FROM 'Pärnu mnt 211 (Tallinn)';

COMMIT;
