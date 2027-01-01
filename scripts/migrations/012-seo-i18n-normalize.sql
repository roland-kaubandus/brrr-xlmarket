-- Migration 012 — RU-keele lubamine + taxonomy_node_seo NORMALISEERIMINE row-per-locale
-- (HARD RULE #14: uus keel = tõlke-rida + profiil-fail, 0 koodimuudatust).
--
-- ENNE: taxonomy_node_seo = veerg-per-locale (description_et/_en, tagline_et/_en) → iga uus
--       keel nõudis uut veergu + koodimuudatust igas lugejas/kirjutajas (HARD #14 rikkumine).
-- PÄRAST: row-per-locale (node_id, locale, description, tagline, …), PK (node_id, locale).
--         Uus keel = INSERT rida. Lugejad pivot'ivad dünaamiliselt (scripts/lib/seo-i18n.mjs).
--
-- taxonomy_node_translation: CHECK laiendatud 'ru'-ga (es = HARD #14 test-profiil juba olemas).
-- Vana tabel → taxonomy_node_seo_legacy (UNDO + audit; EI kustutata).
-- Idempotentne: kui uus tabel juba (node_id, locale) PK-ga → skip normaliseerimine.

BEGIN;

-- 1) translation CHECK: lisa 'ru' (ja hoia 'es' test-profiili).
ALTER TABLE taxonomy_node_translation DROP CONSTRAINT IF EXISTS taxonomy_node_translation_locale_check;
ALTER TABLE taxonomy_node_translation
  ADD CONSTRAINT taxonomy_node_translation_locale_check
  CHECK ((locale)::text = ANY (ARRAY['et','en','es','ru']::text[]));

-- 2) taxonomy_node_seo normaliseerimine (ainult kui veel veerg-per-locale = PK (node_id) üksi).
DO $$
DECLARE
  is_rowper boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'taxonomy_node_seo' AND column_name = 'locale'
  ) INTO is_rowper;

  IF NOT is_rowper THEN
    -- uus normaliseeritud tabel
    CREATE TABLE taxonomy_node_seo_new (
      node_id        TEXT NOT NULL REFERENCES product_category(id) ON DELETE CASCADE,
      locale         VARCHAR(5) NOT NULL CHECK ((locale)::text = ANY (ARRAY['et','en','es','ru']::text[])),
      description    TEXT,
      tagline        TEXT,
      source_batch   TEXT,
      seo_gate_pass  BOOLEAN,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (node_id, locale)
    );

    -- ET-read (ainult kus sisu olemas)
    INSERT INTO taxonomy_node_seo_new (node_id, locale, description, tagline, source_batch, seo_gate_pass, created_at, updated_at)
      SELECT node_id, 'et', description_et, tagline_et, source_batch, seo_gate_pass, created_at, updated_at
      FROM taxonomy_node_seo
      WHERE description_et IS NOT NULL OR tagline_et IS NOT NULL;

    -- EN-read
    INSERT INTO taxonomy_node_seo_new (node_id, locale, description, tagline, source_batch, seo_gate_pass, created_at, updated_at)
      SELECT node_id, 'en', description_en, tagline_en, source_batch, seo_gate_pass, created_at, updated_at
      FROM taxonomy_node_seo
      WHERE description_en IS NOT NULL OR tagline_en IS NOT NULL;

    -- vana → legacy (UNDO + audit, EI kustutata)
    ALTER TABLE taxonomy_node_seo RENAME TO taxonomy_node_seo_legacy;
    ALTER TABLE taxonomy_node_seo_new RENAME TO taxonomy_node_seo;

    CREATE INDEX IF NOT EXISTS idx_taxonomy_node_seo_batch
      ON taxonomy_node_seo(source_batch) WHERE source_batch IS NOT NULL;

    DROP TRIGGER IF EXISTS trg_taxonomy_node_seo_updated ON taxonomy_node_seo;
    CREATE TRIGGER trg_taxonomy_node_seo_updated
      BEFORE UPDATE ON taxonomy_node_seo
      FOR EACH ROW EXECUTE FUNCTION taxonomy_touch_updated_at();
  END IF;
END $$;

COMMIT;
