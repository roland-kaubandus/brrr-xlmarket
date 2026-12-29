-- 032-homepage-settings.sql
--
-- Avalehe seaded KONTEINERI-FAILIST → ANDMEBAASI (xl_setting, migratsioon 027).
-- Tarmo correction 1 (2026-12-29): slider_pins/slider_excludes JA homepage_overrides
-- peavad PÜSIMA redeploy üle. Coolify redeploy = docker recreate → konteineri-failis
-- (process.cwd()/data/*.json) olev admin-sisestus HÄVIB. DB jääb → püsiv.
--
-- Võtmed (value_text = JSON):
--   homepage_overrides  — avalehe L1-mooduli override'id (L1 handle → kuni 6 esiletõstetud handle)
--                         (varem storefront /app/data/homepage-overrides.json)
--   slider_pins         — avalehe slaidri käsitsi-kinnitatud tooted (handle[], järjekorras ees)
--   slider_excludes     — avalehe slaidrist käsitsi-välistatud tooted (handle[])
--
-- l1_l2_overrides (backend klassifikaatori reeglid) seemnedatakse ERALDI loader'ist
-- (src/loaders/hydrate-l1l2-overrides.ts) git-baseline'ist esimesel boot'il — mitte siit,
-- et 44-võtmelist JSON-i mitte inline'ida migratsiooni.
--
-- Idempotentne: ON CONFLICT DO NOTHING → korduv jooks ei kirjuta olemas-väärtust üle.
-- Käivitatakse KÄSITSI psql-iga stack-luku all (nagu 026/028 — mitte Medusa-migratsioon).

BEGIN;

INSERT INTO xl_setting (key, value_text, updated_at, updated_by) VALUES
  ('homepage_overrides', '{"overrides":{}}', now(), 'migration-032'),
  ('slider_pins',        '[]',               now(), 'migration-032'),
  ('slider_excludes',    '[]',               now(), 'migration-032')
ON CONFLICT (key) DO NOTHING;

COMMIT;
