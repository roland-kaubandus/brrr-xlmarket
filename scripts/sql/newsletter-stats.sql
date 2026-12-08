-- newsletter-stats.sql — SSoT uudiskirja-nõusolekute KOONDSTATISTIKA (HARD RULE #5: üks allikas,
-- kaks tarbijat). Tarbijad:
--   (a) scripts/weekly-qa.sh [4b]  → host `docker exec <db> psql -tA -f -` → Telegrami nädala-rida.
--   (b) backend/src/api/admin/newsletter/route.ts → pg `client.query(fs.readFileSync(...))` → admin-tiles.
-- Tagastab TÄPSELT ÜHE rea, ühe JSON-veeru `stats` → mõlemad tarbijad parsivad identselt (väldib
-- parsimis-triivi). READ-ONLY (ainult SELECT). "Sel nädalal" = viimased 7 päeva (created_at).
-- NB: re-subscriber (varem loobunud, nüüd uuesti confirmed) säilitab vana created_at (ON CONFLICT ei
-- muuda) → EI loeta "uueks sel nädalal"; "uus" = päriselt uus aadress. See on tahtlik semantika.
WITH win AS (
  SELECT (now() - interval '7 days') AS wk
),
wk_by_source AS (
  SELECT source, count(*)::int AS n
  FROM newsletter_consent, win
  WHERE created_at >= win.wk AND status = 'confirmed'
  GROUP BY source
)
SELECT json_build_object(
  'active_total',       (SELECT count(*)::int FROM newsletter_consent WHERE status = 'confirmed' AND unsubscribed_at IS NULL),
  'unsubscribed_total', (SELECT count(*)::int FROM newsletter_consent WHERE status = 'unsubscribed'),
  'pending_total',      (SELECT count(*)::int FROM newsletter_consent WHERE status = 'pending'),
  'week_new_total',     (SELECT count(*)::int FROM newsletter_consent, win WHERE created_at >= win.wk AND status = 'confirmed'),
  'week_by_source',     COALESCE((SELECT json_object_agg(source, n) FROM wk_by_source), '{}'::json)
) AS stats;
